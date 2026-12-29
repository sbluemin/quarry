import { test, expect } from "./ui-fixture.mjs";

const search = (page) =>
  page.getByRole("combobox", { name: "소스 및 객체 검색" });
const tree = (page) => page.locator(".source-tree");
const button = (root, name) => root.getByRole("button", { name, exact: true });

test("탐색기 · 검색어를 유지해 지정한 DB만 읽고 동명 테이블에서 콘솔로 이동", async ({
  page,
  bridge,
}) => {
  const profiles = await bridge.invoke("add_demos");
  const mysql = profiles.find((p) => p.engine === "mysql");
  const maria = profiles.find((p) => p.engine === "mariadb");
  const calls = [];
  const invoke = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (cmd === "run") calls.push({ id: args.id, ...args.request });
    return invoke(cmd, args);
  };
  await page.goto("/");
  const input = search(page);
  const selected = page
    .getByRole("listbox", { name: "검색 결과" })
    .getByRole("option", { selected: true });
  await page.keyboard.press("ControlOrMeta+k");
  await input.fill("orders");
  await expect(selected).toHaveCount(0);
  await input.press("Enter");
  await input.fill("mysql orders");
  await expect(selected).toHaveAccessibleName(
    /Local MySQL.*quarry_demo.*목록 불러오기/,
  );
  expect(calls).toEqual([]);
  await input.press("Enter");
  await expect(selected).toHaveAccessibleName(/orders.*Local MySQL/);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("mysql orders");
  expect(calls.filter((c) => c.action === "objects")).toMatchObject([
    { id: mysql.id, database: mysql.database },
  ]);
  expect(
    calls.every(
      (c) => c.id === mysql.id && ["objects", "databases"].includes(c.action),
    ),
  ).toBe(true);
  await input.press("Enter");
  await expect(
    page.getByRole("gridcell", { name: "Q-10001", exact: true }),
  ).toBeVisible();
  await expect(button(tree(page), "orders")).toHaveAttribute(
    "aria-current",
    "page",
  );
  await button(tree(page), maria.name).click();
  await expect(button(tree(page), "orders")).toHaveCount(2);

  await page.keyboard.press("ControlOrMeta+k");
  await page.keyboard.type("orders");
  await expect(selected).toHaveAccessibleName(/Local MySQL/);
  await input.press("ArrowDown");
  await expect(selected).toHaveAccessibleName(/Local MariaDB/);
  await input.press("Alt+Enter");
  const editor = page.getByLabel("쿼리 편집기");
  await expect(editor).toBeFocused();
  await expect(editor).toContainText("FROM `orders`");
  expect(calls.filter((c) => c.action === "execute")).toEqual([]);
  expect(calls.filter((c) => c.action === "browse")).toMatchObject([
    { id: mysql.id, database: mysql.database, object: "orders" },
  ]);
  await page.keyboard.press("ControlOrMeta+a");
  const query = "SELECT 27 AS probe;";
  await page.keyboard.insertText(query);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(
    page.getByRole("gridcell", { name: "27", exact: true }),
  ).toBeVisible();
  expect(calls.filter((c) => c.action === "execute")).toMatchObject([
    { id: maria.id, database: maria.database, query },
  ]);
});

test("탐색기 · 목록 조회가 실패해도 검색창에 남고 해당 DB의 오류로 이동", async ({
  page,
  bridge,
}) => {
  await bridge.invoke("add_demos");
  const invoke = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (cmd === "run" && args.request.action === "objects")
      throw Error("목록 권한 없음");
    return invoke(cmd, args);
  };
  await page.goto("/");
  const input = search(page);
  await input.fill("mysql orders");
  await page
    .getByRole("option", { name: /Local MySQL.*목록 불러오기/ })
    .click();
  await expect(
    page.getByRole("status").filter({ hasText: "목록을 불러오지 못했습니다" }),
  ).toBeVisible();
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("mysql orders");
  await button(page, "DB 위치 보기").click();
  const db = button(tree(page), "quarry_demo");
  await expect(db).toBeFocused();
  await button(tree(page), "quarry_demo 오류").click();
  await expect(page.getByRole("dialog").locator("pre")).toHaveText(
    "목록 권한 없음",
  );
  await page.keyboard.press("Escape");
  await expect(db).toBeFocused();
});

test("탐색기 · 늦게 도착한 목록이 새 검색의 포커스와 선택을 바꾸지 않는다", async ({
  page,
  bridge,
}) => {
  await bridge.invoke("add_demos");
  let release;
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const invoke = bridge.invoke;
  bridge.invoke = async (cmd, args) => {
    const response = await invoke(cmd, args);
    if (cmd === "run" && args.request.action === "objects") await gate;
    return response;
  };
  await page.goto("/");
  const input = search(page);
  try {
    await input.fill("mysql orders");
    await input.press("Enter");
    await expect(page.getByText("목록 불러오는 중…")).toBeVisible();
    await page.keyboard.press("ControlOrMeta+k");
    await page.keyboard.type("maria");
  } finally {
    release();
  }
  await expect(tree(page).locator('.leaf[title="orders"]')).toHaveCount(1);
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("maria");
  await expect(
    page.getByRole("option", { selected: true }),
  ).toHaveAccessibleName(/Local MariaDB/);
  await input.press("Escape");
  await button(tree(page), "orders").press("Alt+Enter");
  const editor = page.getByLabel("쿼리 편집기");
  await expect(editor).toBeFocused();
  await expect(editor).toContainText("FROM `orders`");
});

test("연결 · 창을 열자마자 이름을 입력하고 엔진 전환 뒤에도 유지", async ({
  page,
}) => {
  await page.goto("/");
  await page.keyboard.press("ControlOrMeta+n");
  const dialog = page.getByRole("dialog", { name: "새 연결" });
  await expect(dialog).toBeVisible();
  await page.keyboard.insertText("매출 조회");
  const name = dialog.getByLabel("연결 이름");
  await expect(name).toHaveValue("매출 조회");
  await button(dialog, "PostgreSQL").click();
  await expect(name).toHaveValue("매출 조회");
  await expect(dialog.getByLabel("읽기 전용")).toBeChecked();
});

test("탐색기 · 최소 폭에서 동명 테이블의 연결명 끝과 DB명을 함께 구분", async ({
  page,
  bridge,
}) => {
  const demos = await bridge.invoke("add_demos");
  const suffixes = ["개발 환경", "읽기 전용"];
  const profiles = ["mysql", "mariadb"].map((engine, i) => ({
    ...demos.find((p) => p.engine === engine),
    name: "본사 서울 데이터 플랫폼 · 커머스 주문 · " + suffixes[i],
  }));
  const invoke = bridge.invoke;
  bridge.invoke = (cmd, args) =>
    cmd === "startup" ? [profiles, false] : invoke(cmd, args);
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await page.getByRole("separator", { name: "사이드바 너비" }).press("Home");
  for (const profile of profiles)
    await button(tree(page), profile.name).click();
  await expect(button(tree(page), "orders")).toHaveCount(2);
  await search(page).fill("orders");
  await page.evaluate(() => document.fonts.ready);
  for (const [i, profile] of profiles.entries()) {
    const result = page.getByRole("option", { name: new RegExp(suffixes[i]) });
    const suffix = result.getByText(new RegExp(suffixes[i]));
    const db = result.getByText(profile.database, { exact: true });
    for (const label of [suffix, db]) {
      await expect(label).toBeInViewport({ ratio: 1 });
      expect(
        await label.evaluate((el) => el.scrollWidth <= el.clientWidth),
      ).toBe(true);
    }
  }
});

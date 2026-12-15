import { test, expect } from "./ui-fixture.mjs";

test.use({ viewport: { width: 1024, height: 680 } });
const btn = (where, name) => where.getByRole("button", { name, exact: true });
const menu = (page, name) => page.getByRole("menuitem", { name, exact: true });
const dlg = (page) => page.getByRole("dialog");
const groups = (page) => page.locator(".section-toggle .ell");
const source = (page, name) =>
  page.locator(".source").filter({ has: btn(page, "Local " + name) });
const members = (page, name) =>
  page.locator(".source-tree").evaluate((root, name) => {
    const id = Array.from(root.querySelectorAll(".section-heading")).find(
      (row) => row.querySelector("button").getAttribute("aria-label") === name,
    )?.dataset.bucket;
    return Array.from(root.querySelectorAll(".source"))
      .filter((el) => el.dataset.section === id)
      .map((el) => el.querySelector(".source-row .node .ell").textContent);
  }, name);

async function prepare(page, bridge) {
  const profiles = await bridge.invoke("add_demos");
  const calls = [];
  const invoke = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (["run", "save_profile", "remove_profile"].includes(cmd))
      calls.push(cmd);
    return invoke(cmd, args);
  };
  await page.goto("/");
  await expect(btn(page, "Local MySQL")).toBeVisible();
  return { calls, profiles };
}
async function create(page, name, ...names) {
  await btn(page, "섹션 추가").click();
  await dlg(page).getByLabel("섹션 이름").fill(name);
  for (const source of names)
    await dlg(page)
      .getByLabel("Local " + source, { exact: true })
      .check();
  await btn(dlg(page), "섹션 만들기").click();
  await expect(btn(page, name.trim())).toBeVisible();
}

test("섹션 · 사용자 지정 순서, 접힘, 검색, 편집 및 삭제는 연결과 독립적", async ({
  page,
  bridge,
}) => {
  const { calls, profiles } = await prepare(page, bridge);
  await page.getByRole("separator", { name: "사이드바 너비" }).press("Home");
  await expect(groups(page)).toHaveCount(0);
  await create(page, "  주문 운영  ", "MySQL", "SQL Server");
  await btn(page, "Local Redis").click({ button: "right" });
  await menu(page, "새 섹션에 추가").click();
  const name = dlg(page).getByLabel("섹션 이름");
  await expect(
    dlg(page).getByLabel("Local Redis", { exact: true }),
  ).toBeChecked();
  for (const invalid of ["주문 운영 ", "미분류"]) {
    await name.fill(invalid);
    await expect(btn(page, "섹션 만들기")).toBeDisabled();
    await expect(dlg(page).getByRole("alert")).toBeVisible();
  }
  await name.fill("캐시");
  await name.press("Enter");
  await btn(page, "Local MariaDB").dragTo(btn(page, "주문 운영"));
  await expect
    .poll(() => members(page, "주문 운영"))
    .toEqual(["Local MySQL", "Local SQL Server", "Local MariaDB"]);
  await btn(page, "Local MariaDB").press("Alt+ArrowUp");
  await btn(page, "캐시").dragTo(btn(page, "주문 운영"));
  await expect(groups(page)).toHaveText(["캐시", "주문 운영", "미분류"]);
  await btn(page, "캐시").press("Alt+ArrowDown");
  await expect(groups(page)).toHaveText(["주문 운영", "캐시", "미분류"]);
  await btn(page, "주문 운영").click();
  await page.reload();
  await expect(btn(page, "주문 운영")).toHaveAttribute(
    "aria-expanded",
    "false",
  );
  await expect(btn(page, "Local MariaDB")).toBeHidden();
  expect(await members(page, "주문 운영")).toEqual([
    "Local MySQL",
    "Local MariaDB",
    "Local SQL Server",
  ]);
  const search = page.getByRole("combobox", { name: "소스 및 객체 검색" });
  await search.fill("주문 운영");
  await expect(
    page.getByRole("listbox", { name: "검색 결과" }).getByRole("option"),
  ).toHaveCount(3);
  await search.press("Escape");
  await btn(page, "주문 운영").press("Shift+F10");
  await menu(page, "섹션 편집").click();
  await name.fill("프로덕션");
  await dlg(page).getByLabel("Local Redis", { exact: true }).check();
  await btn(dlg(page), "저장").click();
  await expect(groups(page)).toHaveText(["프로덕션", "캐시", "미분류"]);
  for (const section of ["캐시", "프로덕션"]) {
    await btn(page, section).click({ button: "right" });
    await menu(page, "섹션 삭제").click();
    await btn(dlg(page), "섹션 삭제").click();
  }
  await expect(groups(page)).toHaveCount(0);
  await expect(page.locator(".source:visible")).toHaveCount(7);
  expect(calls).toEqual([]);
  expect(await bridge.invoke("profiles")).toEqual(profiles);
});

test("섹션 · DB 바로가기와 원래 그룹에서 모두 찾고 이동, 원본과 선택을 유지", async ({
  page,
  bridge,
}) => {
  const { calls } = await prepare(page, bridge);
  await create(page, "주문", "MySQL");
  await create(page, "즐겨찾기");
  const mysql = source(page, "MySQL");
  await btn(page, "Local MySQL").click();
  await mysql.getByTitle("orders", { exact: true }).click();
  const cell = page.getByRole("gridcell", { name: "Q-10012", exact: true });
  await cell.click();
  const db = mysql.locator(".branch .node").first();
  await db.click({ button: "right" });
  await menu(page, "즐겨찾기").click();
  const pin = page.locator(".section-shortcut");
  await expect(pin).toContainText("quarry_demo");
  await btn(page, "주문").click();
  await expect(mysql).toBeHidden();
  const count = calls.length;
  const search = page.getByRole("combobox", { name: "소스 및 객체 검색" });
  for (const term of ["즐겨찾기 orders", "주문 orders"]) {
    await search.fill(term);
    await expect(
      page.getByRole("listbox", { name: "검색 결과" }).getByRole("option"),
    ).toHaveCount(1);
  }
  await search.press("Escape");
  await search.press("Escape");
  await expect(btn(page, "주문")).toBeFocused();
  await pin.click();
  await expect(db).toBeFocused();
  await expect(cell).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ControlOrMeta+p");
  await dlg(page).getByRole("combobox").fill("즐겨찾기 orders");
  await expect(dlg(page).getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Escape");
  expect(calls.length).toBe(count);
  await page.reload();
  await expect(pin).toBeVisible();
  await btn(page, "즐겨찾기").click({ button: "right" });
  await menu(page, "섹션 편집").click();
  await expect(dlg(page).getByLabel("Local MySQL · quarry_demo")).toBeChecked();
  await btn(dlg(page), "취소").click();
  await pin.press("Shift+F10");
  await menu(page, "바로가기 제거").click();
  await expect(pin).toHaveCount(0);
  await btn(page, "모두 접기").click();
  await btn(page, "현재 탭 위치 찾기").click();
  await expect(mysql.getByTitle("orders", { exact: true })).toBeFocused();
  await expect(page.locator(".tab")).toHaveCount(1);
  await expect(page.getByRole("gridcell").first()).toBeVisible();
});

test("섹션 · 새 연결 기본 섹션, 기존 연결 편집과 Redis 탐색 상태", async ({
  page,
  bridge,
}) => {
  const { calls } = await prepare(page, bridge);
  await create(page, "캐시", "Redis");
  await create(page, "다른 프로젝트");
  await btn(page, "캐시").press("Shift+F10");
  await menu(page, "연결 추가").click();
  const select = dlg(page).getByRole("combobox", { name: "섹션", exact: true });
  await expect(select.locator("option:checked")).toHaveText("캐시");
  await page.keyboard.press("Escape");
  await btn(page, "Local MySQL").hover();
  await btn(page, "Local MySQL 설정").click();
  await select.selectOption({ label: "다른 프로젝트" });
  await btn(dlg(page), "저장").click();
  await expect
    .poll(() => members(page, "다른 프로젝트"))
    .toEqual(["Local MySQL"]);
  await btn(page, "Local Redis").click();
  const scan = source(page, "Redis").getByPlaceholder(/SCAN/);
  await scan.fill("inventory:*");
  await scan.press("Enter");
  await expect(source(page, "Redis").locator(".leaf").first()).toBeVisible();
  const count = calls.length;
  await btn(page, "Local Redis").click({ button: "right" });
  await menu(page, "다른 프로젝트").click();
  await btn(page, "다른 프로젝트").click();
  await expect(scan).toBeHidden();
  await btn(page, "다른 프로젝트").click();
  await expect(scan).toHaveValue("inventory:*");
  await expect(source(page, "Redis").locator(".leaf").first()).toBeVisible();
  expect(calls.length).toBe(count);
});

test("섹션 · 같은 Redis 키를 두 환경에서 구분하고 실행 없이 콘솔과 클립보드로 전달", async ({
  page,
  bridge,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.copied = text;
        },
      },
    });
  });
  const { calls } = await prepare(page, bridge);
  const copied = () => page.evaluate(() => window.copied);
  await create(page, "캐시", "Redis", "Redis Cluster");
  const name = "inventory:SKU-210";
  for (const profile of ["Redis", "Redis Cluster"]) {
    await btn(page, "Local " + profile).click();
    await source(page, profile).getByTitle(name, { exact: true }).click();
    await expect(page.getByRole("gridcell", { name: "stock" })).toBeVisible();
  }
  const count = calls.length;
  await page.keyboard.press("ControlOrMeta+p");
  await dlg(page).getByRole("combobox").fill("캐시 210");
  await expect(dlg(page).getByRole("option")).toHaveCount(2);
  await dlg(page)
    .getByRole("option", { name: /Cluster/ })
    .click();
  const leaf = source(page, "Redis").getByTitle(name, { exact: true });
  await leaf.press("ControlOrMeta+c");
  await expect.poll(copied).toBe(name);
  await leaf.click({ button: "right" });
  await menu(page, "새 콘솔에서 열기").click();
  const w = page.locator(".workspace:not([hidden])");
  await expect(w.getByLabel("쿼리 편집기")).toContainText(
    'TYPE "' + name + '"',
  );
  await expect(btn(w, "Local Redis")).toBeVisible();
  expect(calls.length).toBe(count);
  await btn(page, "캐시").click();
  await btn(page, "Local SQL Server").click();
  const orders = source(page, "SQL Server").getByTitle("orders", {
    exact: true,
  });
  await orders.press("Shift+F10");
  await menu(page, "전체 이름 복사").click();
  await expect.poll(copied).toBe("[quarry_demo].[dbo].[orders]");
  await expect(orders).toBeFocused();
  await orders.press("ControlOrMeta+c");
  await expect.poll(copied).toBe("orders");
});

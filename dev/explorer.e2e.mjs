import { test, expect } from "./ui-fixture.mjs";

test("탐색기 · 로컬 검색, 방향키 탐색, 접어 둔 소스에서 테이블 열기", async ({
  page,
  bridge,
}) => {
  const profiles = await bridge.invoke("add_demos");
  const mysql = profiles.find((p) => p.engine === "mysql");
  const reads = [];
  const invoke = bridge.invoke;
  bridge.invoke = (command, args) => {
    if (command === "run") reads.push(args.id);
    return invoke(command, args);
  };
  await page.goto("/");
  const tree = page.locator(".source-tree");
  const source = tree.getByRole("button", { name: mysql.name, exact: true });
  const orders = tree.getByRole("button", { name: "orders", exact: true });
  const search = page.getByRole("combobox", { name: "소스 및 객체 검색" });
  const options = page
    .getByRole("listbox", { name: "검색 결과" })
    .getByRole("option");
  await expect(source).toHaveAttribute("aria-expanded", "false");

  await page.keyboard.press("ControlOrMeta+k");
  await expect(search).toBeFocused();
  await search.fill("orders");
  await expect(page.getByText("검색 결과가 없습니다")).toBeVisible();
  await search.fill("mysql");
  await expect(options).toHaveCount(1);
  expect(reads).toEqual([]);
  await search.press("Enter");
  await expect(orders).toBeVisible();
  await expect(source).toBeFocused();
  await source.press("ArrowRight");
  await expect(tree.locator(".branch .node").first()).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(orders).toBeHidden();
  await page.keyboard.press("ArrowRight");
  await expect(orders).toBeVisible();
  await source.click();
  await expect(source).toHaveAttribute("aria-expanded", "false");
  await page.keyboard.press("ControlOrMeta+k");
  await search.fill("order");
  await expect(options).toHaveCount(2);
  await search.press("ArrowDown");
  await expect(options.nth(1)).toHaveAttribute("aria-selected", "true");
  await search.press("ArrowUp");
  await expect(options.first()).toHaveAttribute("aria-selected", "true");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await expect(source).toHaveAttribute("aria-expanded", "false");
  await search.fill("mysql orders");
  await expect(options).toHaveCount(1);
  if (process.env.QUARRY_SNAPSHOTS)
    await page.screenshot({ path: "/tmp/quarry-explorer.png" });
  await search.press("Enter");
  await expect(orders).toHaveAttribute("aria-current", "page");
  await expect(
    page.getByRole("gridcell", { name: "Q-10001", exact: true }),
  ).toBeVisible();
  expect([...new Set(reads)]).toEqual([mysql.id]);
});

test("시작 · 엔진 선택 시 맞는 포트와 설정을 바로 열기", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.goto("/");
  const group = page.getByRole("group", { name: "데이터베이스 연결" });
  const setup = page.getByRole("dialog", { name: "새 연결" });
  for (const [engine, port] of [
    ["MySQL", "3306"],
    ["MariaDB", "3306"],
    ["SQL Server", "1433"],
    ["Redis", "6379"],
    ["Redis Cluster", "6379"],
    ["MongoDB", "27017"],
  ]) {
    await group
      .getByRole("button", { name: engine + " 연결", exact: true })
      .click();
    await expect(
      setup.getByRole("button", { name: engine, exact: true }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(setup.getByLabel("포트", { exact: true })).toHaveValue(port);
    await page.keyboard.press("Escape");
    await expect(setup).toHaveCount(0);
  }
});

test("탐색기 · 모두 접은 뒤 활성 탭으로 돌아가기", async ({ page }) => {
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  const tree = page.locator(".source-tree");
  const orders = tree.getByRole("button", { name: "orders", exact: true });
  await expect(orders).toHaveAttribute("aria-current", "page");
  await tree
    .getByRole("button", { name: "Local MariaDB", exact: true })
    .click();
  const expanded = tree.locator('.source-row [aria-expanded="true"]');
  await expect(expanded).toHaveCount(2);
  const collapse = page.getByRole("button", { name: "모두 접기", exact: true });
  await collapse.click();
  await expect(expanded).toHaveCount(0);
  await expect(collapse).toBeDisabled();
  const search = page.getByRole("combobox", { name: "소스 및 객체 검색" });
  await search.fill("mariadb");
  await page.getByRole("button", { name: "현재 탭 위치 찾기" }).click();
  await expect(search).toHaveValue("");
  await expect(expanded).toHaveCount(1);
  await expect(orders).toBeFocused();
  await expect(orders).toBeInViewport();
  await expect(page.locator(".tab")).toHaveCount(1);
  await orders.press("ArrowLeft");
  const node = tree.locator(".active-db .node");
  await expect(node).toBeFocused();
  await node.press("ArrowLeft");
  await expect(orders).toBeHidden();
  await page.getByRole("button", { name: "현재 탭 위치 찾기" }).click();
  await expect(orders).toBeFocused();
});

test("연결 목록 · 여러 조건으로 필터하고 키보드로 탐색할 때 서버 조회 없음", async ({
  page,
  bridge,
}) => {
  const demos = await bridge.invoke("add_demos");
  const mysql = demos.find((p) => p.engine === "mysql");
  const profiles = Array.from({ length: 32 }, (_, i) => ({
    ...mysql,
    id: "mock-" + i,
    name: "개발 " + i,
    host: "host" + i + ".test",
  }));
  const invoke = bridge.invoke;
  const reads = [];
  bridge.invoke = (cmd, args) => {
    if (cmd === "startup") return [profiles, false];
    if (cmd === "run") reads.push(args);
    return invoke(cmd, args);
  };
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const filter = page.getByRole("textbox", { name: "연결 목록 필터" });
  const list = page.locator(".home-list button");
  await expect(list).toHaveCount(32);
  const before = await filter.boundingBox();
  await filter.fill("mysql host31");
  await expect(list).toHaveCount(1);
  expect((await filter.boundingBox()).y).toBe(before.y);
  await filter.press("Escape");
  await filter.press("ArrowDown");
  await expect(list.first()).toBeFocused();
  await list.first().press("End");
  await expect(list.last()).toBeFocused();
  await expect(list.last()).toBeInViewport();
  await list.last().press("Escape");
  await expect(filter).toBeFocused();

  await page.keyboard.press("ControlOrMeta+k");
  const search = page.getByRole("combobox", { name: "소스 및 객체 검색" });
  await search.fill("mysql host31");
  await expect(page.getByRole("option")).toHaveCount(1);
  await search.fill("개발");
  await search.press("PageDown");
  await expect(page.getByRole("option").first()).toHaveAttribute(
    "aria-selected",
    "false",
  );
  await expect(page.getByRole("option", { selected: true })).toBeInViewport();
  await search.press("Escape");
  await search.press("ArrowUp");
  const sources = page.locator(".source-row .node");
  await expect(sources.last()).toBeFocused();
  await sources.last().press("PageUp");
  await expect(sources.last()).not.toBeFocused();
  await expect(page.locator(".source-row .node:focus")).toBeInViewport();
  await page.keyboard.press("Home");
  await expect(sources.first()).toBeFocused();
  expect(reads).toEqual([]);
});

test("Redis 탐색기 · 고정 헤더를 접어도 포커스와 SCAN 다음 페이지 유지", async ({
  page,
  bridge,
}) => {
  const redis = (await bridge.invoke("add_demos")).find(
    (p) => p.engine === "redis",
  );
  const profiles = Array.from({ length: 40 }, (_, i) => ({
    ...redis,
    id: "cache-" + i,
    name: "캐시 " + i,
    database: "0",
  }));
  const scans = [];
  const invoke = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (cmd === "startup") return [profiles, false];
    if (cmd !== "run") return invoke(cmd, args);
    const request = args.request;
    if (request.action === "databases") return { objects: [{ name: "0" }] };
    scans.push(request.cursor);
    return {
      cursor: request.cursor ? "" : "100",
      objects: Array.from({ length: 100 }, (_, i) => ({
        name: "session:" + (Number(request.cursor) + i),
        schema: "",
        kind: "string",
      })),
    };
  };
  await page.goto("/");
  const tree = page.locator(".source-tree");
  const source = tree.locator(".source-row .node").first();
  const db = tree.locator(".branch .node");
  const keys = tree.locator(".leaf");
  await source.click();
  await tree.getByRole("button", { name: "키 더 보기" }).click();
  await expect(keys).toHaveCount(200);
  await keys.last().focus();
  await keys.last().press("PageUp");
  await expect(source).toBeInViewport();
  await expect(db).toBeInViewport();
  const key = tree.locator(".leaf:focus");
  await expect(key).toBeInViewport();
  const pinned = await db.boundingBox();
  expect((await key.boundingBox()).y).toBeGreaterThanOrEqual(
    pinned.y + pinned.height,
  );
  await key.press("ArrowLeft");
  await expect(db).toBeFocused();
  await db.press("ArrowLeft");
  await expect(db).toBeInViewport();
  await db.press("ArrowRight");
  await expect(keys).toHaveCount(200);
  await source.click();
  await source.click();
  await expect(keys).toHaveCount(200);
  expect(scans).toEqual(["", "100"]);
  await db.hover();
  await tree.getByRole("button", { name: "객체 새로고침" }).click();
  await expect(keys).toHaveCount(100);
  expect(scans).toEqual(["", "100", ""]);
});

test("Redis · SCAN 조건 변경 실패 시 이전 키나 커서가 남지 않고 같은 조건을 다시 시도", async ({
  page,
  bridge,
}) => {
  await bridge.invoke("add_demos");
  const invoke = bridge.invoke;
  const cursors = [];
  bridge.invoke = async (cmd, args) => {
    if (cmd !== "run" || args.request.action !== "objects")
      return invoke(cmd, args);
    cursors.push(args.request.cursor);
    if (cursors.length === 2) throw new Error("테스트 연결 끊김");
    const response = await invoke(cmd, args);
    return cursors.length === 1 ? { ...response, cursor: "123" } : response;
  };
  await page.goto("/");
  const tree = page.locator(".source-tree");
  await tree.getByRole("button", { name: "Local Redis", exact: true }).click();
  await expect(tree.getByTitle("inventory:SKU-210")).toBeVisible();
  const more = tree.getByRole("button", { name: "키 더 보기" });
  await expect(more).toBeVisible();
  const pattern = tree.getByLabel("SCAN 패턴");
  await pattern.fill("queue:*");
  await pattern.press("Enter");
  await expect(tree.getByText(/테스트 연결 끊김/)).toBeVisible();
  await expect(tree.locator(".leaf")).toHaveCount(0);
  await expect(more).toHaveCount(0);
  const field = page.getByRole("combobox", { name: "소스 및 객체 검색" });
  await field.fill("SKU-210");
  await expect(page.getByText("검색 결과가 없습니다")).toBeVisible();
  await field.press("Escape");
  await pattern.press("Enter");
  await expect(tree.getByTitle("queue:shipping")).toBeVisible();
  expect(cursors).toEqual(["", "", ""]);
});

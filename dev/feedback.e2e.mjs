import { test, expect } from "./ui-fixture.mjs";

test.use({ viewport: { width: 1024, height: 680 } });
const btn = (root, name) => root.getByRole("button", { name, exact: true });
const work = (page) => page.locator(".workspace:not([hidden])");
const src = (page, name) =>
  page.locator(".source").filter({ has: btn(page, "Local " + name) });
const cell = (root, name) =>
  root.getByRole("gridcell", { name, exact: true }).first();
const menu = (page, name) => page.getByRole("menuitem", { name, exact: true });
const dialog = (page) => page.getByRole("dialog").last();
const count = (page, n) =>
  expect(work(page).locator(".result-count")).toHaveText(n + "행");

async function setup(page, bridge) {
  await bridge.invoke("add_demos");
  const calls = [];
  const invoke = bridge.invoke;
  bridge.invoke = async (cmd, args) => {
    if (cmd === "run") calls.push({ id: args.id, ...args.request });
    return invoke(cmd, args);
  };
  await page.goto("/");
  await expect(btn(page, "Local MySQL")).toBeVisible();
  return calls;
}
async function orders(page, name = "MySQL") {
  const source = src(page, name);
  const table = source.getByTitle("orders", { exact: true });
  if (!(await table.isVisible())) await btn(source, "Local " + name).click();
  await table.click();
  await count(page, 100);
  return work(page);
}
async function filter(page, query, compare = false) {
  const input = work(page).getByLabel("필터 조건");
  await input.press("ControlOrMeta+a");
  await page.keyboard.insertText(query);
  await input.press(compare ? "Alt+Enter" : "ControlOrMeta+Enter");
}
async function create(page, name, ...names) {
  await btn(page, "섹션 추가").click();
  const d = dialog(page);
  await d.getByLabel("섹션 이름").fill(name);
  for (const n of names)
    await d.getByLabel("Local " + n, { exact: true }).check();
  await btn(d, "섹션 만들기").click();
  await expect(btn(page, name)).toBeVisible();
}

test("탐색기와 작업 탭 사이 포커스에 맞춰 새 콘솔의 연결과 DB를 결정한다", async ({
  page,
  bridge,
}) => {
  const calls = await setup(page, bridge);
  const w = await orders(page);
  await filter(page, "order_no = 'Q-10230'");
  await count(page, 1);
  await create(page, "대조용");
  const maria = src(page, "MariaDB");
  await btn(maria, "Local MariaDB").click();
  await maria.locator(".branch .node").first().click({ button: "right" });
  await menu(page, "대조용").click();
  const shortcut = page.locator(".section-shortcut");
  await shortcut.click();
  await page.keyboard.press("ControlOrMeta+t");
  await expect(btn(w, "Local MariaDB")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+1");
  for (const action of ["shortcut", "switch", "plus"]) {
    await shortcut.click();
    await cell(w, "Q-10230").click();
    await page.keyboard.press("ArrowRight");
    if (action === "shortcut") await page.keyboard.press("ControlOrMeta+t");
    if (action === "switch") {
      await page.keyboard.press("ControlOrMeta+p");
      await dialog(page).getByRole("combobox").fill("새 콘솔");
      await dialog(page)
        .getByRole("option", { name: "새 콘솔", exact: true })
        .click();
    }
    if (action === "plus")
      await btn(page.locator(".titlebar"), "새 콘솔 열기").click();
    await expect(btn(w, "Local MySQL")).toBeVisible();
    await expect(w.getByLabel("쿼리 편집기")).toContainText("orders");
    await page.keyboard.press("ControlOrMeta+1");
    await count(page, 1);
  }
  await page.keyboard.press("ControlOrMeta+3");
  await shortcut.click();
  await w.getByLabel("쿼리 편집기").click();
  await page.keyboard.press("ControlOrMeta+t");
  await expect(btn(w, "Local MySQL")).toBeVisible();
  expect(calls.filter((c) => c.action === "execute")).toHaveLength(0);
});

test("표와 탐색기 찾기는 단축키 직후의 첫 글자를 보존하고 다시 열면 기존 검색어를 교체한다", async ({
  page,
  bridge,
}) => {
  await setup(page, bridge);
  const w = await orders(page);
  const find = w.getByRole("search").getByRole("textbox");
  const tree = page.locator("#tree-search");
  async function typeImmediately(key, field, prefix, suffix) {
    await page.keyboard.press("ControlOrMeta+" + key);
    await page.keyboard.insertText(prefix);
    await page.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => done())),
    );
    await page.keyboard.insertText(suffix);
    await expect(field).toHaveValue(prefix + suffix);
  }
  await typeImmediately("f", find, "Q-10", "010");
  await typeImmediately("f", find, "Q-10", "050");
  await find.press("Escape");
  await page.keyboard.press("ControlOrMeta+b");
  await typeImmediately("k", tree, "Local ", "MySQL");
  await typeImmediately("k", tree, "Local ", "MariaDB");
});

test("JSON 찾기의 이전 접두어 일치 행은 불일치 시 선택·복사하지 않는다", async ({
  page,
  bridge,
  readClipboard,
}) => {
  await setup(page, bridge);
  const w = await orders(page, "MongoDB");
  await filter(page, '{"status":"paid"}');
  await count(page, 48);
  await btn(w, "JSON").click();
  await page.keyboard.press("ControlOrMeta+f");
  const find = w.getByRole("search").getByRole("textbox");
  const copy = w.locator(".jsonview").getByRole("button", { name: /행 복사$/ });
  await find.pressSequentially("Q-10010");
  await expect(find).toHaveValue("Q-10010");
  await expect(w.getByRole("status")).toContainText("일치 없음");
  await expect(copy).toHaveCount(0);
  await expect(w.locator(".json-entry[aria-current=true]")).toHaveCount(0);
  await find.fill("Q-10011");
  await copy.click();
  expect(JSON.parse(await readClipboard()).orderNo).toBe("Q-10011");
  await find.fill("Q-19999");
  await expect(copy).toHaveCount(0);
  await find.press("Escape");
  await expect(copy).toHaveCount(0);
  await expect(btn(w, "현재 페이지 복사")).toBeVisible();
});

test("필터링한 마지막 표는 재시작 후 범위를 확인하기 전까지 자동 조회하지 않는다", async ({
  page,
  bridge,
}) => {
  const calls = await setup(page, bridge);
  await orders(page);
  await filter(page, "order_no = 'Q-10230'");
  await count(page, 1);
  await expect
    .poll(() => page.evaluate(() => JSON.parse(localStorage.last).filtered))
    .toBe(true);
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(
    "Q-10230",
  );
  const start = calls.length;
  for (let i = 0; i < 2; i++) {
    await page.reload();
    await expect(page.locator(".resume-object")).toContainText(
      "Local MySQL · quarry_demo.orders",
    );
    expect(
      calls.slice(start).filter((c) => c.action === "browse"),
    ).toHaveLength(0);
  }
  await btn(page, "필터 없이 첫 페이지 열기").click();
  await count(page, 100);
  expect(calls.slice(start).filter((c) => c.action === "browse")).toHaveLength(
    1,
  );
  await page.reload();
  await count(page, 100);
});

test("섹션 폼을 저장하거나 닫으면 네이티브 종료 경고를 해제하고 콘솔 초안만 계속 보호", async ({
  page,
  bridge,
}) => {
  const invoke = bridge.invoke;
  const updates = [];
  bridge.invoke = (cmd, args) =>
    cmd === "set_unsaved" ? updates.push(args.value) : invoke(cmd, args);
  await page.addInitScript(() => {
    window.isTauri = true;
    Object.defineProperty(navigator, "platform", { value: "MacIntel" });
  });
  await setup(page, bridge);
  await create(page, "고객 문의", "MySQL");
  await expect.poll(() => updates.slice()).toEqual([true, false]);
  await btn(page, "섹션 추가").click();
  await dialog(page).getByLabel("섹션 이름").fill("임시");
  await expect.poll(() => updates.at(-1)).toBe(true);
  await page.keyboard.press("Escape");
  await expect.poll(() => updates.at(-1)).toBe(false);
  await page.keyboard.press("ControlOrMeta+t");
  await work(page).getByLabel("쿼리 편집기").press("End");
  await page.keyboard.insertText(" -- draft");
  await expect.poll(() => updates.at(-1)).toBe(true);
  await create(page, "배치");
  await expect
    .poll(() => updates.slice())
    .toEqual([true, false, true, false, true]);
});

test("새 조건 탭과 최근 필터에서 방향키로 곧바로 결과를 탐색하고 빈 결과는 수정한다", async ({
  page,
  bridge,
}) => {
  await setup(page, bridge);
  const w = await orders(page);
  await filter(page, "channel = 'iOS'", true);
  const grid = w.getByRole("grid");
  await expect(grid).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(w.locator(".current-cell")).toHaveAttribute(
    "data-grid-row",
    "1",
  );
  await filter(page, "status = 'refunded'");
  await count(page, 23);
  await btn(w, "최근 필터").click();
  await page.keyboard.press("Enter");
  await expect(grid).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(w.locator(".current-cell")).toHaveAttribute(
    "data-grid-row",
    "2",
  );
  await filter(page, "id = -1", true);
  await expect(w.getByLabel("필터 조건")).toBeFocused();
  await count(page, 0);
});

test("최근 필터 · 즉시 반환되는 조회는 표로, Esc는 최근 필터 버튼으로 돌아간다", async ({
  page,
  bridge,
}) => {
  await setup(page, bridge);
  const w = await orders(page);
  // Return an actual page without a second IPC round trip. This exposes the
  // race with a disabled trigger losing focus on a later browser frame.
  await page.evaluate(() => {
    const api = window.__TAURI_INTERNALS__;
    const invoke = api.invoke;
    let cached;
    api.invoke = async (command, args) => {
      const match =
        command === "run" && args.request?.filter === "channel = 'iOS'";
      if (match && cached) return cached;
      const response = await invoke(command, args);
      if (match) cached = response;
      return response;
    };
  });
  await filter(page, "channel = 'iOS'");
  await expect(cell(w, "Q-10001")).toHaveCount(0);
  await expect(cell(w, "Q-10002")).toBeVisible();
  await filter(page, "status = 'refunded'");
  await count(page, 23);
  const recent = btn(w, "최근 필터");
  await recent.click();
  await page.keyboard.press("Escape");
  await expect(recent).toBeFocused();
  await recent.press("Enter");
  await page.keyboard.press("Enter");
  await count(page, 100);
  await expect(w.getByRole("grid")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(w.locator(".current-cell")).toHaveAttribute(
    "data-grid-row",
    "1",
  );
});

test("차트 원본의 행 번호로 선택해도 원래 표에서 해당 행으로 이동한다", async ({
  page,
  bridge,
}) => {
  await setup(page, bridge);
  const w = await orders(page);
  await btn(w, "차트").click();
  await w.getByRole("button", { name: /refunded.*9행/ }).click();
  const d = dialog(page);
  const row = d.getByRole("rowheader", { name: "2", exact: true });
  await row.click();
  const value = await d
    .locator('[data-grid-row="1"][data-grid-col="1"]')
    .textContent();
  await btn(d, "표에서 보기").click();
  await expect(w.locator(".inspector")).toContainText(value);
  await expect(w.locator(".current-cell")).toBeInViewport();
});

test("DB 바로가기 여러 섹션에 놓기 · 편집, 검색, 바로가기별 제거 및 재시작", async ({
  page,
  bridge,
}) => {
  const calls = await setup(page, bridge);
  await orders(page);
  await cell(work(page), "Q-10012").click();
  const baseline = calls.length;
  await btn(page, "섹션 추가").click();
  const d = dialog(page);
  await d.getByLabel("섹션 이름").fill("배송 추적");
  await d.evaluate((el) =>
    Promise.all(el.getAnimations().map((a) => a.finished)),
  );
  const y = await d.boundingBox();
  await btn(d, "DB 바로가기").click();
  await d.getByLabel("DB 검색").fill("quarry_demo");
  await d.getByLabel("Local MySQL · quarry_demo").check();
  await d.getByLabel("Local MariaDB · quarry_demo").check();
  expect((await d.boundingBox()).y).toBe(y.y);
  await btn(d, "섹션 만들기").click();
  const pins = page.locator(".section-shortcut");
  await expect(pins).toHaveCount(2);
  await pins.first().press("Shift+F10");
  await menu(page, "새 섹션에 추가").click();
  await d.getByLabel("섹션 이름").fill("월간 마감");
  await btn(d, "섹션 만들기").click();
  await expect(pins).toHaveCount(3);
  const mysql = src(page, "MySQL");
  await mysql.locator(".branch .node").first().press("Shift+F10");
  for (const name of ["배송 추적", "월간 마감"])
    await expect(menu(page, name)).toHaveAttribute("aria-current", "true");
  await page.keyboard.press("Escape");
  for (const name of ["배송 추적", "월간 마감"]) {
    await page.keyboard.press("ControlOrMeta+k");
    const search = page.getByRole("combobox", { name: "소스 및 객체 검색" });
    await search.fill(name + " orders");
    await expect(page.getByRole("listbox").getByRole("option")).toHaveCount(1);
    await search.press("Escape");
    await page.keyboard.press("ControlOrMeta+p");
    await d.getByRole("combobox").fill(name + " orders");
    await expect(d.getByRole("option")).toHaveCount(1);
    await page.keyboard.press("Escape");
  }
  await btn(page, "월간 마감").click({ button: "right" });
  await menu(page, "섹션 편집").click();
  await d.getByLabel("DB 검색").fill("마감 없음");
  await expect(d.getByLabel("Local MySQL · quarry_demo")).toHaveCount(0);
  await d.getByLabel("DB 검색").fill("Redis 0");
  await d.getByLabel("Local Redis · DB 0", { exact: true }).check();
  await btn(d, "저장").click();
  await expect(pins).toHaveCount(4);
  expect(calls.slice(baseline)).toHaveLength(0);
  await expect(work(page).locator(".current-cell")).toHaveText("Q-10012");
  await page.reload();
  await expect(pins).toHaveCount(4);
  await pins.nth(2).press("Shift+F10");
  await menu(page, "바로가기 제거").click();
  await expect(pins).toHaveCount(3);
  await expect(pins.first()).toContainText("Local MySQL");
  await expect(pins.last()).toContainText("DB 0");
});

test("끝만 다른 섹션과 동일 주문 표의 환경 및 조건을 좁은 화면에서도 식별한다", async ({
  page,
  bridge,
}) => {
  await setup(page, bridge);
  const base =
    "커머스 데이터 플랫폼 · 대한민국 서울 · 정기결제 정산 파이프라인 - ";
  await create(page, base + "운영", "MySQL");
  await create(page, base + "검증", "MariaDB");
  const mysql = src(page, "MySQL");
  await btn(mysql, "Local MySQL").press("Shift+F10");
  for (const suffix of ["운영", "검증"]) {
    const item = menu(page, base + suffix);
    await expect(item).toHaveAttribute("title", base + suffix);
    await expect(item).toBeInViewport({ ratio: 0.99 });
    expect(
      await item
        .locator(".section-destination")
        .evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 &&
            el.scrollHeight <= el.clientHeight + 1,
        ),
    ).toBe(true);
  }
  await page.keyboard.press("Escape");
  await page.setViewportSize({ width: 1580, height: 920 });
  for (const name of ["MySQL", "MariaDB"]) {
    await orders(page, name);
    await filter(page, "status = 'paid'", true);
    await count(page, 70);
  }
  const tabs = page.locator(".tab-context");
  await expect(tabs).toHaveText([
    "Local MySQL · 전체",
    "Local MySQL · status=paid",
    "Local MariaDB · 전체",
    "Local MariaDB · status=paid",
  ]);
  await expect
    .poll(() =>
      page
        .locator(".tab-label .ell")
        .evaluateAll((es) =>
          es.every((e) => e.clientWidth + 1 >= e.scrollWidth),
        ),
    )
    .toBe(true);
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.keyboard.press("ControlOrMeta+p");
  const d = dialog(page);
  await d.getByRole("combobox").fill("orders");
  await expect(d.getByRole("option")).toHaveCount(4);
  await expect(
    d.getByRole("option").last().locator(".switch-status"),
  ).toHaveText("현재 탭");
  const paid = d.getByRole("option", {
    name: /orders Local MariaDB · status = 'paid'/,
  });
  await expect(paid).toContainText("검증");
  await expect(paid).toBeInViewport({ ratio: 0.98 });
  await d.getByRole("combobox").fill("orders 운영 paid");
  await expect(d.getByRole("option")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(btn(work(page), "Local MySQL")).toBeVisible();
  await count(page, 70);
});

test("긴 섹션 목록에서 이동한 연결 및 새 빈 섹션을 포커스와 함께 노출한다", async ({
  page,
  bridge,
}) => {
  await setup(page, bridge);
  const all = Array.from({ length: 22 }, (_, i) => ({
    name: i === 21 ? "야간 백업" : "업무 " + (i + 1),
    id: "g-" + i,
    collapsed: i === 21,
    members: i === 0 ? [{ id: "demo-13306" }] : [],
  }));
  await page.evaluate(
    (v) => localStorage.setItem("sourceSections.v1", JSON.stringify(v)),
    all,
  );
  await page.reload();
  const mysql = btn(src(page, "MySQL"), "Local MySQL");
  await mysql.press("Shift+F10");
  await menu(page, "야간 백업").press("Enter");
  await expect(mysql).toBeFocused();
  await expect(mysql).toBeInViewport({ ratio: 0.98 });
  await expect(btn(page, "야간 백업")).toBeInViewport({ ratio: 0.98 });
  await page.keyboard.press("Enter");
  await expect(mysql).toHaveAttribute("aria-expanded", "true");
  await expect(
    src(page, "MySQL").getByTitle("orders", { exact: true }),
  ).toBeVisible();
  await mysql.press("Shift+F10");
  await menu(page, "업무 1").click();
  await expect(mysql).toBeInViewport({ ratio: 0.98 });
  await expect(btn(page, "업무 1")).toBeInViewport({ ratio: 0.98 });
  await create(page, "빈 섹션");
  await expect(btn(page, "빈 섹션")).toBeInViewport({ ratio: 0.98 });
  await expect(btn(page, "빈 섹션")).toBeFocused();
});

test("폭 208에서도 Redis와 Cluster의 이름을 읽고 연결 메뉴로 콘솔을 연다", async ({
  page,
  bridge,
}) => {
  await setup(page, bridge);
  await create(page, "캐시", "Redis", "Redis Cluster");
  await page.getByRole("separator", { name: "사이드바 너비" }).press("Home");
  const cluster = src(page, "Redis Cluster");
  for (const name of ["Redis", "Redis Cluster", "MariaDB"]) {
    const source = src(page, name);
    const button = btn(source, "Local " + name);
    await button.hover();
    await button.focus();
    await expect(
      source.locator(".source-row .tree-tools button:visible"),
    ).toHaveCount(1);
    const tail = button.locator(
      ".ell:not(.section-label), .section-label > span:last-child",
    );
    await expect(tail).toContainText(name.split(" ").at(-1));
    expect(
      await tail.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
    ).toBe(true);
  }
  await btn(cluster, "Local Redis Cluster").hover();
  await btn(cluster, "Local Redis Cluster 연결 메뉴").click();
  await menu(page, "연결 설정").click();
  await expect(dialog(page)).toBeVisible();
  await page.keyboard.press("Escape");
  await btn(cluster, "Local Redis Cluster").press("Shift+F10");
  await menu(page, "콘솔 열기").click();
  await expect(btn(work(page), "Local Redis Cluster")).toBeVisible();
  await expect(work(page).getByLabel("쿼리 편집기")).toBeFocused();
});

test("더보기에서 Esc로 돌아와 연결·DB·바로가기·섹션의 키보드 탐색을 이어간다", async ({
  page,
  bridge,
  browserName,
}) => {
  const reads = await setup(page, bridge);
  await create(page, "주문", "MySQL", "MariaDB");
  await page.getByRole("separator", { name: "사이드바 너비" }).press("Home");
  // Reserve the same space as the Windows WebView2 scrollbar, including on
  // hosts with overlay scrollbars. Do not double-count a real gutter.
  await page.locator(".source-tree").evaluate((tree) => {
    const gutter = tree.offsetWidth - tree.clientWidth;
    tree.style.marginInlineEnd = Math.max(0, 10 - gutter) + "px";
  });
  const mysql = src(page, "MySQL");
  const toggle = btn(mysql, "Local MySQL");
  const more = btn(mysql, "Local MySQL 연결 메뉴");
  await toggle.focus();
  await page.keyboard.press(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await expect(more).toBeFocused();
  await page.keyboard.press("Enter");
  await page.keyboard.press("ArrowDown");
  await expect(menu(page, "연결 설정")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(toggle).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(btn(src(page, "MariaDB"), "Local MariaDB")).toBeFocused();
  const dismiss = async (row, trigger) => {
    await row.hover();
    await trigger.click();
    await expect(page.getByRole("menu")).toBeVisible();
    await page.mouse.move(550, 310);
    await page.keyboard.press("Escape");
    await expect(row).toBeFocused();
  };
  await dismiss(toggle, more);
  await toggle.click();
  const db = mysql.locator(".branch .node").first();
  const dbMenu = btn(mysql, "quarry_demo 메뉴");
  await expect(mysql.getByTitle("orders", { exact: true })).toBeVisible();
  await dismiss(db, dbMenu);
  await expect(db).toHaveAccessibleName("quarry_demo");
  expect(
    await db
      .locator(".ell")
      .evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  await page.keyboard.press("ArrowDown");
  await expect(mysql.locator(".leaf").first()).toBeFocused();
  await db.press("Shift+F10");
  await menu(page, "주문").click();
  const shortcut = page.locator(".section-shortcut");
  await dismiss(shortcut, btn(page, "quarry_demo 바로가기 메뉴"));
  await dismiss(btn(page, "주문"), btn(page, "주문 섹션 메뉴"));
  await page.keyboard.press("ArrowDown");
  await expect(toggle).toBeFocused();
  const n = reads.length;
  await shortcut.press("Shift+F10");
  await menu(page, "콘솔 열기").click();
  await expect(btn(work(page), "Local MySQL")).toBeVisible();
  await expect(work(page).getByLabel("쿼리 편집기")).toBeFocused();
  expect(reads.slice(n).filter((r) => r.action === "execute")).toHaveLength(0);
});

test("두 연결에서 같은 열로 주문을 비교할 때 네 탭 모두 주문번호 끝까지 표시한다", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1580, height: 920 });
  await setup(page, bridge);
  for (const db of ["MySQL", "MariaDB"]) {
    await orders(page, db);
    await filter(page, "order_no = 'Q-10230'");
    await count(page, 1);
  }
  const tabs = page.locator(".tab-context");
  for (const i of [2, 1]) {
    await page.keyboard.press("ControlOrMeta+" + i);
    await filter(page, "order_no = 'Q-10231'", true);
    await expect(cell(work(page), "Q-10231")).toBeVisible();
    await expect(tabs).toHaveCount(5 - i);
    await expect
      .poll(() =>
        page
          .locator(".tab-label .ell")
          .evaluateAll((es) =>
            es.every((el) => el.scrollWidth <= el.clientWidth + 1),
          ),
      )
      .toBe(true);
  }
  await expect(tabs).toHaveText([
    "Local MySQL · Q-10230",
    "Local MariaDB · Q-10230",
    "Local MariaDB · Q-10231",
    "Local MySQL · Q-10231",
  ]);
  await expect(page.locator(".tab").last()).toHaveAttribute(
    "title",
    /order_no = 'Q-10231'/,
  );
  await expect(page.locator(".tab").first()).toBeInViewport({ ratio: 0.98 });
});

test("빠른 비교 조회도 표로 포커스를 넘기고 느린 결과는 탐색기 입력을 방해하지 않는다", async ({
  page,
  bridge,
}) => {
  await setup(page, bridge);
  const w = await orders(page);
  await filter(page, "status = 'paid'");
  await count(page, 70);
  // Replay a real page in the same task, before Chrome blurs the editor
  // in the now hidden tab, then hold the next response during navigation.
  await page.evaluate(async () => {
    const api = window.__TAURI_INTERNALS__;
    const run = api.invoke.bind(api);
    const output = await run("run", {
      id: "demo-13306",
      job: crypto.randomUUID(),
      request: {
        action: "browse",
        database: "quarry_demo",
        object: "orders",
        filter: "status = 'paid'",
        limit: 100,
      },
    });
    let fast = true;
    api.invoke = async (cmd, args) => {
      if (cmd !== "run" || args.request.action !== "browse")
        return run(cmd, args);
      if (fast) {
        fast = false;
        return output;
      }
      return new Promise((resolve) => {
        window.releaseLookup = () => resolve(output);
      });
    };
  });
  await filter(page, "status = 'paid'", true);
  await expect(page.locator(".tab")).toHaveCount(2);
  await expect(w.getByRole("grid")).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(w.locator(".current-cell")).toHaveText("4");
  await filter(page, "status = 'paid'", true);
  await expect(page.locator(".tab")).toHaveCount(3);
  await page.keyboard.press("ControlOrMeta+k");
  const search = page.getByRole("combobox", { name: "소스 및 객체 검색" });
  await search.fill("Maria");
  await page.evaluate(() => window.releaseLookup());
  await count(page, 70);
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("Maria");
});

test("최근 조건을 실행 없이 수정하거나 새 탭으로 열어 현재 결과를 유지한다", async ({
  page,
  bridge,
}) => {
  const calls = await setup(page, bridge);
  const w = await orders(page);
  await filter(page, "id = 12");
  await expect(cell(w, "Q-10012")).toBeVisible();
  await filter(page, "id = 42");
  await cell(w, "Q-10042").click();
  const start = calls.length;
  await btn(w, "최근 필터").click();
  await page.keyboard.press("ArrowRight");
  await expect(menu(page, "id = 12 편집")).toBeFocused();
  await page.keyboard.press("Enter");
  const input = w.getByLabel("필터 조건");
  await expect(input).toBeFocused();
  await page.keyboard.type("3");
  await expect(input).toHaveText("id = 123");
  await expect(cell(w, "Q-10042")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(input).toHaveText("id = 42");
  expect(calls.slice(start)).toEqual([]);
  await btn(w, "최근 필터").click();
  await menu(page, "id = 12 새 탭에서 조회").click();
  await expect(cell(w, "Q-10012")).toBeVisible();
  expect(calls.filter((c) => c.action === "browse").at(-1)).toMatchObject({
    filter: "id = 12",
    offset: 0,
    database: "quarry_demo",
    object: "orders",
  });
  await page.keyboard.press("ControlOrMeta+1");
  await expect(w.locator(".current-cell")).toHaveText("Q-10042");
  await expect(input).toHaveText("id = 42");
});

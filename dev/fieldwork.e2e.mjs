import { test, expect } from "./ui-fixture.mjs";
const button = (where, name) =>
  where.getByRole("button", { name, exact: typeof name === "string" });
const cell = (where, name) =>
  where.getByRole("gridcell", { name, exact: true }).first();
const active = (page) => page.locator(".workspace:not([hidden])");
async function open(page, bridge, db = "MySQL", table = "orders") {
  await bridge.invoke("add_demos");
  await page.goto("/");
  const src = page
    .locator(".source")
    .filter({ has: button(page, "Local " + db) });
  await button(src, "Local " + db).click();
  await src.getByTitle(table, { exact: true }).click();
  const w = active(page);
  await expect(w.getByRole("gridcell").first()).toBeVisible();
  return w;
}
test.use({ viewport: { width: 1152, height: 720 } });

async function wideResult(page, bridge) {
  const w = await open(page, bridge, "SQL Server");
  await button(w, "콘솔 열기").click();
  const editor = w.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(`SELECT o.*, c.*, i.*, p.*, t.*, s.*
FROM orders o LEFT JOIN customers c ON c.id=o.customer_id
LEFT JOIN order_items i ON i.order_id=o.id LEFT JOIN products p ON p.id=i.product_id
LEFT JOIN payments t ON t.order_id=o.id LEFT JOIN shipments s ON s.order_id=o.id
ORDER BY o.id, i.id;`);
  await editor.press("ControlOrMeta+Enter");
  await expect(
    w.getByRole("columnheader", { name: "tracking_no" }),
  ).toHaveCount(1);
  return w;
}
async function freezeThrough(w, name) {
  await w
    .getByRole("columnheader", { name, exact: true })
    .click({ button: "right" });
  await w.getByRole("menuitem", { name: "여기까지 열 고정" }).click();
}

test("34열 JOIN · 주문 번호를 고정하고 같은 행에서 중복 열로 이동, 표와 헤더 정렬", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const w = await wideResult(page, bridge);
  const g = w.getByRole("grid");
  const order = cell(w, "Q-10004");
  await order.click();
  const left = (await order.boundingBox()).x;
  await freezeThrough(w, "order_no");
  const selected = g.locator(".current-cell");
  const pinned = g.locator('[role="columnheader"][data-frozen]');
  await expect(pinned).toHaveText(["id", "order_no"]);
  await g.press("End");
  await expect(selected).toHaveAttribute("data-grid-col", "33");
  await expect(selected).toBeInViewport({ ratio: 0.98 });
  await expect(order).toBeInViewport();
  expect((await order.boundingBox()).x).toBeCloseTo(left, 0);
  await g.press("ControlOrMeta+f");
  await button(w, "열 이름").click();
  const field = w.locator(".page-find input");
  await field.fill("order_id");
  await expect(w.locator(".page-find")).toContainText("전체 34열 · 1 / 3");
  for (const [key, index] of [
    ["Enter", 26],
    ["Enter", 31],
    ["Enter", 15],
    ["Shift+Enter", 31],
  ]) {
    await field.press(key);
    await expect(selected).toHaveAttribute("data-grid-col", String(index));
    await expect(selected).toHaveAttribute("data-grid-row", "6");
    await expect(selected).toBeInViewport({ ratio: 0.98 });
    const pin = await pinned.last().boundingBox();
    expect((await selected.boundingBox()).x).toBeGreaterThanOrEqual(
      pin.x + pin.width - 1,
    );
  }
  await field.fill("TRACKING_NO");
  await expect(selected).toHaveAttribute("data-grid-col", "33");
  await field.press("Escape");
  await g.press("Enter");
  await expect(w.locator(".inspector")).toBeVisible();
  await expect(selected).toBeInViewport({ ratio: 0.98 });
  await expect(order).toBeInViewport();
  await g.press("Home");
  await g.press("ArrowRight");
  await g.press("ArrowRight");
  await expect(selected).toHaveAttribute("data-grid-col", "2");
  await expect.poll(() => g.evaluate((el) => el.scrollLeft)).toBe(0);
  await pinned.last().getByRole("button").press("Shift+F10");
  await w.getByRole("menuitem", { name: "열 고정 해제" }).click();
  await expect(pinned).toHaveCount(0);
});

test("테이블 열 고정 · 너비와 페이지가 바뀌어도 겹치지 않고 원래 폭에서 복귀", async ({
  page,
  bridge,
}) => {
  const w = await open(page, bridge);
  const pinned = w.locator('[role="columnheader"][data-frozen]');
  await freezeThrough(w, "status");
  await expect(pinned).toHaveCount(4);
  await button(w, "다음 페이지").click();
  await expect(cell(w, "Q-10101")).toBeVisible();
  await expect(pinned).toHaveCount(4);
  await cell(w, "Q-10101").dblclick();
  await page.setViewportSize({ width: 1024, height: 680 });
  await expect.poll(() => pinned.count()).toBeLessThan(4);
  await page.setViewportSize({ width: 1450, height: 850 });
  await expect(pinned).toHaveCount(4);
  await button(w, "구조").click();
  await expect(pinned).toHaveCount(0);
  await button(w, "데이터").click();
  await expect(pinned).toHaveCount(4);
});
test("탭 왕복 · 쿼리 원문, 표, 값 찾기와 미적용 필터 사이에 포커스를 섞지 않는다", async ({
  page,
  bridge,
}) => {
  const w = await wideResult(page, bridge);
  const editor = w.getByLabel("쿼리 편집기");
  const original = await editor.textContent();
  const tabs = page.locator(".tabstrip .tab > button:first-child");
  await cell(w, "Q-10004").click();
  await page.keyboard.press("End");
  await page.keyboard.press("ControlOrMeta+1");
  await page.keyboard.press("ControlOrMeta+l");
  await page.keyboard.insertText("total_krw > 1000");
  await tabs.nth(1).click();
  const grid = w.getByRole("grid");
  await expect(grid).toBeFocused();
  await page.keyboard.press("ArrowLeft");
  await expect(w.locator(".current-cell")).toHaveAttribute(
    "data-grid-col",
    "32",
  );
  expect(await editor.textContent()).toBe(original);
  await page.keyboard.press("ControlOrMeta+f");
  const field = w.locator(".page-find input");
  await field.fill("Q-10008");
  await tabs.first().click();
  await expect(w.getByLabel("필터 조건")).toBeFocused();
  await expect(w.getByLabel("필터 조건")).toHaveText("total_krw > 1000");
  await page.keyboard.press("ControlOrMeta+p");
  await page
    .getByRole("combobox", { name: "탭, 쿼리 및 작업 찾기" })
    .fill("콘솔 1");
  await page.keyboard.press("Enter");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("Q-10008");
  await expect(w.locator(".current-cell")).toHaveText("Q-10008");
  await field.press("Escape");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+1");
  await page.keyboard.press("ControlOrMeta+2");
  await expect(editor).toBeFocused();
  await expect(w.getByRole("button", { name: /^선택 실행/ })).toBeVisible();
});

test("편집기 최소 높이 · 찾기/바꾸기 패널이 코드 공간을 가리지 않고 원래 높이로 복귀", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const w = await open(page, bridge);
  await button(w, "콘솔 열기").click();
  await page.getByRole("separator", { name: "사이드바 너비" }).press("End");
  await page.getByRole("separator", { name: "편집기 높이 조절" }).press("Home");
  const height = (loc) => loc.evaluate((el) => el.clientHeight);
  const pane = w.locator(".editorbox");
  await expect.poll(() => height(pane)).toBe(96);
  const editor = w.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+f");
  const search = pane.locator("input[name=search]");
  await expect(search).toBeFocused();
  await search.fill("SELECT");
  const replace = pane.locator("input[name=replace]");
  await replace.fill("select");
  await expect
    .poll(() => height(pane.locator(".cm-scroller")))
    .toBeGreaterThanOrEqual(95);
  await page.keyboard.press("ControlOrMeta+1");
  await page.keyboard.press("ControlOrMeta+2");
  await expect(replace).toBeFocused();
  await expect(replace).toHaveValue("select");
  await replace.press("Escape");
  await expect(editor).toBeFocused();
  await expect.poll(() => height(pane)).toBe(96);
});

test("가로 스크롤바 위로 마지막 행 전체를 노출하고 넓은 화면에서는 여백을 없앤다", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1800, height: 720 });
  const w = await open(page, bridge);
  const grid = w.getByRole("grid");
  await cell(w, "Q-10001").click();
  await grid.press("ControlOrMeta+ArrowDown");
  const last = cell(w, "Q-10100");
  await expect(w.locator(".current-cell")).toHaveText("Q-10100");
  const gap = () =>
    last.evaluate((el) => {
      const root = el.closest('[role="grid"]');
      const bottom = root.getBoundingClientRect().top + root.clientHeight;
      return Math.round(bottom - el.getBoundingClientRect().bottom);
    });
  await expect.poll(gap).toBe(0);
  await page.setViewportSize({ width: 1024, height: 720 });
  await expect
    .poll(() => grid.evaluate((el) => el.scrollWidth > el.clientWidth))
    .toBe(true);
  const overlay = await grid.evaluate(
    (el) => el.clientHeight === el.offsetHeight,
  );
  if (overlay) await expect.poll(gap).toBeGreaterThanOrEqual(17);
  else await expect.poll(gap).toBe(0);
  // Start on the previous order. A click caught by the overlay must not
  // look successful just because the intended row was already selected.
  await cell(w, "Q-10099").click();
  const area = await grid.boundingBox();
  const rect = await last.boundingBox();
  const x = rect.x + rect.width / 2;
  await page.mouse.move(x, area.y + area.height - 4);
  await page.mouse.click(x, rect.y + rect.height - 3);
  await expect(w.locator(".current-cell")).toHaveText("Q-10100");
  await page.mouse.move(x, area.y + area.height - 4);
  await last.dblclick({ delay: 60 });
  await expect(w.locator(".inspector")).toContainText("Q-10100");
});

test("주문 확인 중 새로고침과 구조 왕복 후 마지막 행, 상세 검색, 수동 너비 유지", async ({
  page,
  bridge,
}) => {
  const w = await open(page, bridge);
  const grid = w.getByRole("grid");
  const header = w.getByRole("columnheader", { name: "order_no" });
  const resize = header.locator(".resize-col");
  const pos = await resize.boundingBox();
  await page.mouse.move(pos.x + pos.width / 2, pos.y + 10);
  await page.mouse.down();
  await page.mouse.move(pos.x + 87, pos.y + 10);
  await page.mouse.up();
  const width = (await header.boundingBox()).width;
  expect(width).toBeGreaterThan(150);
  for (const n of [101, 201]) {
    await button(w, "다음 페이지").click();
    await expect(cell(w, "Q-" + (10000 + n))).toBeVisible();
    expect((await header.boundingBox()).width).toBe(width);
  }
  await cell(w, "Q-10201").click();
  await grid.press("ControlOrMeta+End");
  const selected = cell(w, "Q-10256");
  await selected.dblclick();
  const search = w.getByPlaceholder("필드명 또는 값 찾기");
  await search.fill("order_no");
  await selected.click();
  const before = await grid.evaluate((el) => el.scrollTop);
  for (const action of ["refresh", "schema"]) {
    if (action === "refresh") await grid.press("ControlOrMeta+r");
    else {
      await button(w, "구조").click();
      await expect(
        w.getByRole("columnheader", { name: "열 이름" }),
      ).toBeVisible();
      await button(w, "데이터").click();
    }
    await expect(w.locator(".current-cell")).toHaveText("Q-10256");
    await expect(search).toHaveValue("order_no");
    await expect(selected).toBeInViewport({ ratio: 0.95 });
    expect((await header.boundingBox()).width).toBe(width);
    expect(await grid.evaluate((el) => el.scrollTop)).toBe(before);
  }
  await button(w, "이전 페이지").click();
  // Stepping backwards now continues at the last row of that page in
  // the same column. Only that row's details should be visible.
  await expect(w.locator(".current-cell")).toHaveText("Q-10200");
  await expect(cell(w, "Q-10200")).toBeInViewport();
  await expect(w.locator(".inspector")).toContainText("Q-10200");
  await expect(w.locator(".inspector")).not.toContainText("Q-10256");
  await expect(grid).toBeFocused();
  await expect(header).toBeVisible();
  expect((await header.boundingBox()).width).toBe(width);
});

test("환불액에서 집계에 포함된 9건만 저장하고 재조회 없이 원래 94행으로 이동", async ({
  page,
  bridge,
}) => {
  const w = await open(page, bridge);
  await button(w, "차트").click();
  await w
    .getByLabel("집계", { exact: true })
    .selectOption({ label: "total_krw 합계" });
  let requests = 0;
  const actual = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (cmd === "run" && args.request.action === "browse") requests++;
    return actual(cmd, args);
  };
  const bar = w.getByRole("button", { name: /refunded.*907,800.*9행/ });
  await bar.press("Enter");
  const details = page.getByRole("dialog", { name: "그룹 원본" });
  await expect(details.locator(".group-summary")).toContainText("907,800");
  await expect(details.getByRole("gridcell", { name: "refunded" })).toHaveCount(
    9,
  );
  await button(details, "내보내기").click();
  const save = page.getByRole("dialog", { name: "결과 내보내기" });
  await expect(save.locator("option:checked")).toHaveText(
    "그룹 원본 · refunded · 9행",
  );
  await button(save, "JSON 저장").click();
  await expect(save).toBeHidden();
  const rows = JSON.parse(bridge.exports[0].data);
  expect(rows).toHaveLength(9);
  expect(rows.every((r) => r.status === "refunded")).toBe(true);
  expect(rows.reduce((s, r) => s + r.total_krw, 0)).toBe(907800);
  await cell(details, "Q-10094").click();
  await button(details, "표에서 보기").click();
  await expect(details).toBeHidden();
  await expect(w.locator(".current-cell")).toHaveText("Q-10094");
  await expect(w.locator(".current-cell")).toBeInViewport();
  await expect(w.locator(".inspector")).toContainText("행 상세 · 94");
  await button(w, "차트").click();
  await bar.click();
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await expect(bar).toBeVisible();
  expect(requests).toBe(0);
});

test("MongoDB JSON에서 중첩 필드를 찾고 해당 문서만 복사, 페이지와 표까지 이어서 확인", async ({
  page,
  bridge,
  readClipboard,
}) => {
  const w = await open(page, bridge, "MongoDB");
  // Only the seeded orders have fixed row numbers. A concurrent duplicate-key
  // scenario may temporarily add a document with a string _id before them.
  const filter = w.getByLabel("필터 조건");
  await filter.fill('{"orderNo":{"$gte":"Q-10001","$lte":"Q-10168"}}');
  await filter.press("Enter");
  await expect(w.getByText("적용됨")).toBeVisible();
  const json = w.locator(".jsonview"),
    entry = json.locator('[aria-current="true"]');
  await cell(w, "Q-10012").click();
  await button(w, "JSON").click();
  const before = await json.locator("pre").textContent();
  await page.keyboard.press("ControlOrMeta+f");
  const input = w.getByRole("search").getByRole("textbox");
  const term = '"sku": "KR-0006"';
  await input.fill(term);
  await expect(w.getByRole("status")).toContainText("1 / 18");
  await input.press("Shift+Enter");
  await expect(w.getByRole("status")).toContainText("18 / 18");
  await expect(entry.locator("mark").first()).toBeInViewport();
  expect((await entry.locator("mark").allTextContents()).join("")).toBe(term);
  await expect(json.locator("pre")).toHaveText(before);
  await button(json, "92행 복사").click();
  await expect
    .poll(readClipboard)
    .toBe(JSON.stringify(JSON.parse(before)[91], null, 2));
  await button(json, "현재 페이지 복사").click();
  await expect.poll(readClipboard).toBe(before);
  await input.press("Escape");
  await button(w, "데이터").click();
  await expect(w.locator(".current-cell")).toHaveText("Q-10092");
  await expect(w.locator(".current-cell")).toBeInViewport();
  await button(w, "JSON").click();
  await button(w, /현재 페이지에서 찾기/).click();
  await input.fill("q-10156");
  await expect(w.getByRole("status")).toContainText("일치 없음");
  await button(w, "다음 페이지").click();
  await expect(w.getByRole("status")).toContainText("1 / 1");
  await expect(entry.locator("mark")).toHaveText("Q-10156");
  await expect(entry.locator("mark")).toBeInViewport();
  await button(w, "대소문자 구분").click();
  await expect(w.getByRole("status")).toContainText("일치 없음");
  await expect(entry).toHaveCount(0);
  await expect(entry.locator("mark")).toHaveCount(0);
  await expect(button(json, "156행 복사")).toHaveCount(0);
  await input.fill("Q-10156");
  await expect(entry.locator("mark")).toHaveText("Q-10156");
  await input.press("Escape");
  await button(json, "156행 복사").click();
  expect(JSON.parse(await readClipboard()).orderNo).toBe("Q-10156");
});

test("최근 필터에서 성공한 조건만 선택하며 원래의 마지막 페이지와 셀로 돌아온다", async ({
  page,
  bridge,
}) => {
  const w = await open(page, bridge, "MariaDB");
  const history = button(w, "최근 필터");
  const input = w.getByLabel("필터 조건");
  const apply = async (value) => {
    await input.fill(value);
    await input.press("Shift+Enter");
  };
  for (const order of ["Q-10101", "Q-10201"]) {
    await button(w, "다음 페이지").click();
    await expect(cell(w, order)).toBeVisible();
  }
  await cell(w, "Q-10201").click();
  await page.keyboard.press("ControlOrMeta+End");
  await cell(w, "Q-10256").click();
  await apply("id = 12");
  await expect(cell(w, "Q-10012")).toBeVisible();
  await apply("misspelled_name = 1");
  await expect(w.getByRole("alert")).toBeVisible();
  await button(w, "이전 조건 복원").click();
  await history.click();
  const menu = w.getByRole("menu", { name: "최근 필터" });
  await expect(menu.locator(".recent-filter-row")).toHaveCount(1);
  await expect(menu).toContainText("201행부터");
  await page.keyboard.press("Enter");
  await expect(w.locator(".current-cell")).toHaveText("Q-10256");
  await expect(w.locator(".current-cell")).toBeInViewport({ ratio: 0.97 });
  await expect(w.locator(".result-foot")).toContainText("201 – 256");
  await input.fill("id = 42");
  await expect(history).toBeDisabled();
  await page.keyboard.press("Escape");
  await history.click();
  await expect(
    menu.getByRole("menuitem", { name: "id = 12", exact: true }),
  ).toHaveText("id = 12");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(history).toBeFocused();
});

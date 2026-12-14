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

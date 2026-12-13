import { test, expect } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const work = (page) => page.locator(".workspace:not([hidden])");
const cell = (page, name) =>
  work(page).getByRole("gridcell", { name, exact: true }).first();
const count = (page) => work(page).locator(".result-count");
async function open(page, bridge, engine = "mysql", object = "orders") {
  const profiles = await bridge.invoke("add_demos");
  await page.goto("/");
  const tree = page.locator(".source-tree");
  await button(tree, profiles.find((p) => p.engine === engine).name).click();
  await tree.getByTitle(object, { exact: true }).click();
  await expect(work(page).getByRole("gridcell").first()).toBeVisible();
  return work(page);
}
async function filter(page, text) {
  const input = work(page).getByLabel("필터 조건");
  await input.fill(text);
  await input.press("Enter");
}
async function byCell(page, value, action) {
  await cell(page, value).click({ button: "right" });
  await work(page)
    .getByRole("menu")
    .getByRole("menuitem", { name: action })
    .click();
}
async function snap(page, name) {
  if (process.env.QUARRY_SNAPSHOTS)
    await page.screenshot({
      path: "/tmp/quarry-result-" + name + ".png",
      animations: "disabled",
    });
}
test("MySQL · 셀 필터 조합과 이전 페이지 복구", async ({ page, bridge }) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const w = await open(page, bridge);
  await w.getByLabel("페이지 행 수").selectOption("500");
  await expect(count(page)).toHaveText("256행");
  await byCell(page, "paid", "이 값으로 필터");
  await expect(count(page)).toHaveText("70행");
  await cell(page, "Web").click({ button: "right" });
  await snap(page, "menu");
  await w
    .getByRole("menu")
    .getByRole("menuitem", { name: /기존 조건에 추가/ })
    .click();
  await expect(count(page)).toHaveText("29행");
  const input = w.getByLabel("필터 조건");
  const condition = await input.innerText();
  expect(condition).toContain("AND");
  await w.getByLabel("페이지 행 수").selectOption("25");
  await expect(count(page)).toHaveText("25행");
  await button(w, "다음 페이지").click();
  await expect(count(page)).toHaveText("4행");
  const row = await w.getByRole("gridcell").first().innerText();
  await filter(page, "status = 'paid' AND chanell = 'Web'");
  await expect(w.getByRole("alert")).toContainText("chanell");
  await expect(w.locator(".result-body")).toHaveAttribute("inert", "");
  await expect(w.locator(".result-foot")).toContainText("26 – 29");
  await expect(button(w, "행 추가")).toBeDisabled();
  await expect(button(w, "내보내기")).toBeDisabled();
  await snap(page, "recovery");
  await button(w, "필터 수정").click();
  await expect
    .poll(() => page.evaluate(() => window.getSelection().toString()))
    .toBe("chanell");
  await input.press("Escape");
  await expect(input).toHaveText(condition);
  await expect(w.getByRole("grid")).toBeFocused();
  await expect(w.getByRole("alert")).toHaveCount(0);
  await expect(w.getByRole("gridcell").first()).toHaveText(row);
  await expect(button(w, "행 추가")).toBeEnabled();
  // Check the column names in structure view without re-running a failed draft.
  await filter(page, "misspelled_column = 1");
  await expect(w.getByRole("alert")).toBeVisible();
  await button(w, "구조").click();
  await expect(w.getByRole("columnheader", { name: "열 이름" })).toBeVisible();
  await button(w, "데이터").click();
  await expect(w.getByRole("gridcell").first()).toHaveText(row);
  await expect(input).toHaveText("misspelled_column = 1");
  await input.press("Escape");
  await expect(input).toHaveText(condition);
  await byCell(page, "paid", "이 값으로 교체");
  await expect(input).not.toContainText("channel");
  await byCell(page, "Web", "이 값 제외");
  await expect(input).toContainText("NOT");
  await expect(cell(page, "Web")).not.toBeVisible();
});
test("MongoDB · 중첩 AND와 OR, JSON 오류에서 마지막 성공 결과 복원", async ({
  page,
  bridge,
}) => {
  const w = await open(page, bridge, "mongodb");
  await filter(page, '{"customer.city":"서울"}');
  await expect(count(page)).toHaveText("34행");
  await byCell(page, "paid", /기존 조건에 추가/);
  await expect(count(page)).toHaveText("10행");
  await filter(page, '{"status":"paid",}');
  await expect(w.getByRole("alert")).toContainText("쉼표");
  await button(w, "이전 조건 복원").click();
  await expect(w.getByLabel("필터 조건")).toContainText("$and");
  await byCell(page, "paid", /또는 이 값 포함/);
  await expect(count(page)).toHaveText("48행");
  await expect(w.getByLabel("필터 조건")).toContainText("$or");
});
test("MySQL · 페이지 이동과 콘솔 재실행 후 차트 집계·정렬 유지", async ({
  page,
  bridge,
}) => {
  const w = await open(page, bridge);
  await button(w, "차트").click();
  await w.getByLabel("그룹").selectOption({ label: "channel" });
  await w.getByLabel("집계").selectOption({ label: "total_krw 합계" });
  await button(w, "높은 값순").click();
  await button(w, "다음 페이지").click();
  await expect(w.locator(".result-foot")).toContainText("101 – 200");
  await expect(w.locator(".bar-chart header")).toContainText("total_krw 합계");
  await expect(button(w, "낮은 값순")).toBeVisible();
  await button(w, "콘솔 열기").click();
  const editor = w.getByLabel("쿼리 편집기");
  const run = async (where) => {
    await editor.press("ControlOrMeta+a");
    await page.keyboard.insertText(
      "SELECT channel, SUM(total_krw) AS revenue FROM orders " +
        where +
        " GROUP BY channel;",
    );
    await editor.press("ControlOrMeta+Enter");
  };
  await run("");
  await expect(count(page)).toHaveText("3행");
  await button(w, "차트").click();
  await w.getByLabel("집계").selectOption({ label: "revenue 합계" });
  await run("WHERE status='paid'");
  await expect(w.locator(".bar-chart")).toContainText("2,777,900");
  await expect(w.locator(".bar-chart header")).toContainText("revenue 합계");
});
test("Redis · 새로고침 전후 상품 순위 점수 보존", async ({ page, bridge }) => {
  const w = await open(page, bridge, "redis", "leaderboard:products");
  await button(w, "차트").click();
  await expect(w.locator(".bar-chart")).toContainText("931");
  await page.keyboard.press("ControlOrMeta+r");
  await expect(w.locator(".bar-chart")).toContainText("score 합계");
  await expect(w.locator(".bar-chart")).toContainText("931");
});
test("MySQL · 선택행과 전체 내보내기, 페이지와 필터 범위 구분", async ({
  page,
  bridge,
}) => {
  const w = await open(page, bridge);
  await cell(page, "Q-10001").click();
  await page.keyboard.press("Shift+ArrowDown");
  const dialog = page.getByRole("dialog");
  async function save(scope, format) {
    await button(w, "내보내기").click();
    await dialog.getByLabel("저장 범위").selectOption(scope);
    await snap(page, "export-" + scope);
    await button(dialog, format + " 저장").click();
    await expect(dialog).toHaveCount(0);
  }
  await save("selection", "JSON");
  expect(JSON.parse(bridge.exports[0].data).map((r) => r.order_no)).toEqual([
    "Q-10001",
    "Q-10002",
  ]);
  await save("all", "CSV");
  await expect(page.getByText(/256행을 CSV/)).toBeVisible();
  await filter(page, "channel='Web'");
  await expect(w.getByText("적용됨")).toBeVisible();
  await button(w, "다음 페이지").click();
  await expect(count(page)).toHaveText("3행");
  await save("all", "JSON");
  await expect(page.getByText(/103행을 JSON/)).toBeVisible();
});

test("콘솔 · 단일 조회 전체 내보내기 및 취소, 수정한 명령은 재실행하지 않음", async ({
  page,
  bridge,
}) => {
  const w = await open(page, bridge);
  await button(w, "콘솔 열기").click();
  const editor = w.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText("SELECT order_no FROM orders ORDER BY id;");
  await editor.press("ControlOrMeta+Enter");
  await expect(count(page)).toContainText("100행");
  const dialog = page.getByRole("dialog");
  await button(w, "결과 내보내기").click();
  const scope = dialog.getByLabel("저장 범위");
  await scope.selectOption("all");
  const invoke = bridge.invoke;
  let task;
  bridge.invoke = async (cmd, args) => {
    if (cmd === "export_all")
      return await new Promise((resolve) => {
        task = { id: args.job, resolve };
      });
    if (cmd === "cancel" && args.job === task?.id) {
      task.resolve(null);
      return null;
    }
    return invoke(cmd, args);
  };
  await button(dialog, "CSV 저장").click();
  await expect.poll(() => Boolean(task)).toBeTruthy();
  await button(dialog, "내보내기 취소").click();
  await expect(scope).toBeEnabled();
  bridge.invoke = invoke;
  await button(dialog, "CSV 저장").click();
  await expect(page.getByText(/256행을 CSV/)).toBeVisible();
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText("SELECT 1;");
  await button(w, "결과 내보내기").click();
  await expect(scope).toBeVisible();
  await expect(scope.locator('option[value="all"]')).toHaveCount(0);
});

test("MySQL · 금액과 환불의 차액을 차트와 선택 합계에서 정확하게 표시", async ({
  page,
  bridge,
}) => {
  const w = await open(page, bridge);
  await button(w, "콘솔 열기").click();
  const editor = w.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    "SELECT 'retail' AS segment, CAST(9999999999999999.95 AS DECIMAL(20,2)) AS net UNION ALL SELECT 'retail', -9999999999999999.92 UNION ALL SELECT 'online', -87234.00 UNION ALL SELECT 'store', 128.12 UNION ALL SELECT 'free',0",
  );
  await editor.press("ControlOrMeta+Enter");
  await cell(page, "9999999999999999.95").click();
  await page.keyboard.press("Shift+ArrowDown");
  await expect(w.locator(".result-foot")).toContainText("합계 0.03");
  await button(w, "차트").click();
  await w.getByLabel("집계").selectOption({ label: "net 합계" });
  const rows = w.locator(".bar-line");
  await expect(rows.locator("b")).toHaveText([
    "128.12",
    "0.03",
    "0",
    "-87,234",
  ]);
  await expect(rows.nth(1).locator(".bar")).toBeVisible();
  await expect(rows.nth(2).locator(".bar")).toHaveCount(0);
  await button(w, "높은 값순").click();
  await expect(rows.first().locator("b")).toHaveText("-87,234");
});

for (const [engine, condition] of [
  ["mysql", "total_krw > 100000"],
  ["mongodb", '{"total":{"$gt":12000}}'],
]) {
  test(
    engine +
      " · 편집 중인 필터에 셀 조건을 추가하면 Enter로 적용하고 Esc로 취소",
    async ({ page, bridge }) => {
      const w = await open(page, bridge, engine);
      const f = w.getByLabel("필터 조건");
      await f.fill(condition);
      await byCell(page, "paid", /기존 조건에 추가/);
      await expect(f).toBeFocused();
      await expect(w.getByText("미적용")).toBeVisible();
      await expect(w.locator(".result-count")).toHaveText("100행");
      await page.keyboard.press("Escape");
      await expect(f.locator(".cm-placeholder")).toBeVisible();
      await expect(w.getByRole("grid")).toBeFocused();
      await expect(w.locator(".current-cell")).toHaveText("paid");
      await f.fill(condition);
      await byCell(page, "paid", /기존 조건에 추가/);
      const combined = await f.innerText();
      expect(combined).toContain("paid");
      await page.keyboard.press("Enter");
      await expect(w.getByText("적용됨")).toBeVisible();
      await expect(button(w, "적용")).toHaveCount(0);
      await expect(w.locator(".inspector")).toHaveCount(0);
      await expect(f).toHaveText(combined);
      await expect(w.locator(".result-count")).not.toHaveText("100행");
    },
  );
}

test("MySQL · 미적용 필터와 실제 내보내기 조건 구분, JOIN의 중복 열 이름 보존", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const w = await open(page, bridge);
  await w.getByLabel("페이지 행 수").selectOption("25");
  const applied = "status = 'paid' AND total_krw > 100000";
  await filter(page, applied);
  await expect(w.getByText("적용됨")).toBeVisible();
  await button(w, "다음 페이지").click();
  await expect(count(page)).toHaveText("4행");
  const draft = "status = 'refunded'";
  await w.getByLabel("필터 조건").fill(draft);
  const dialog = page.getByRole("dialog");
  const scope = dialog.getByLabel("저장 범위");
  await button(w, "내보내기").click();
  await expect(dialog).toContainText("입력 중인 필터는 제외");
  await expect(dialog.locator("pre")).toHaveText(applied);
  await expect(dialog.locator(".query-keyword")).toHaveText("AND");
  await expect(dialog.locator(".query-string")).toHaveText("'paid'");
  await scope.selectOption("all");
  await expect(dialog.locator("pre")).toHaveText(applied);
  await button(dialog, "JSON 저장").click();
  await expect(page.getByText(/29행을 JSON으로/)).toBeVisible();
  await expect(w.getByLabel("필터 조건")).toHaveText(draft);
  await button(w, "콘솔 열기").click();
  const input = w.getByLabel("쿼리 편집기");
  await input.press("ControlOrMeta+a");
  const query =
    "SELECT o.id, c.id, c.name, p.id, p.amount\nFROM orders o JOIN customers c ON c.id=o.customer_id JOIN payments p ON p.order_id=o.id ORDER BY o.id;";
  await page.keyboard.insertText(query);
  await input.press("ControlOrMeta+Enter");
  await expect(
    w.getByRole("gridcell", { name: "김민서" }).first(),
  ).toBeVisible();
  await button(w, "실행문 보기").click();
  expect(await dialog.locator("pre").textContent()).toBe(query);
  await expect(dialog.locator(".query-table")).toHaveText([
    "orders",
    "customers",
    "payments",
  ]);
  await dialog.press("Escape");
  await button(w, "결과 내보내기").click();
  await scope.selectOption("all");
  expect(await dialog.locator("pre").textContent()).toBe(query);
  await expect(dialog).toContainText("이름이 같은 열");
  await scope.selectOption("page");
  await button(dialog, "CSV 저장").click();
  await expect(dialog).toHaveCount(0);
  const csv = bridge.exports.at(-1).data.split("\r\n");
  expect(csv[0]).toBe('\ufeff"id","id_2","name","id_3","amount"');
  expect(csv[2]).toBe('"2","8","윤지후","2","100000"');
  await button(w, "결과 내보내기").click();
  await button(dialog, "JSON 저장").click();
  await expect(dialog).toHaveCount(0);
  expect(JSON.parse(bridge.exports.at(-1).data)[1]).toMatchObject({
    id: 2,
    id_2: 8,
    id_3: 2,
  });
});

import { expect, test } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });

for (const engine of ["mysql", "mariadb", "sqlserver", "postgresql"]) {
  test(
    engine + " · 여러 SQL 결과 전환과 개별 내보내기",
    async ({ page, bridge }) => {
      const profiles = await bridge.invoke("add_demos");
      const profile = profiles.find((p) => p.engine === engine);
      await page.setViewportSize({ width: 1024, height: 680 });
      await page.goto("/");
      const tree = page.locator(".tree");
      const work = page.locator(".workspace:not([hidden])");
      await tree
        .locator(".source-row .node")
        .filter({ hasText: profile.name })
        .click();
      await button(
        tree,
        engine === "postgresql" ? "public.orders" : "orders",
      ).click();
      await expect(
        work.getByRole("columnheader", { name: "order_no" }),
      ).toBeVisible();
      await button(work, "콘솔 열기").click();
      const editor = work.getByLabel("쿼리 편집기");
      const run = async (sql) => {
        await editor.press("ControlOrMeta+a");
        await page.keyboard.insertText(sql);
        await editor.press("ControlOrMeta+Enter");
      };
      await run(
        [
          "SELECT COUNT(*) AS qty FROM orders;",
          "SELECT SUM(total_krw) AS revenue FROM orders;",
          "SELECT id AS empty_col FROM orders WHERE 1 = 0;",
        ].join("\n"),
      );
      // Batch execution must still pass the existing confirmation gate.
      await button(
        page.getByRole("dialog", { name: "명령 실행 확인" }),
        "실행",
      ).click();
      const tab = (index) =>
        work.getByRole("tab", { name: "결과 " + index, exact: true });
      const panel = work.getByRole("tabpanel");
      await expect(tab(1)).toHaveAttribute("aria-selected", "true");
      await expect(
        panel.getByRole("columnheader", { name: "qty" }),
      ).toBeVisible();
      await expect(panel.getByRole("gridcell")).toHaveText(/^\d+$/);
      await button(work, "차트").click();
      await tab(1).press("ArrowRight");
      await expect(tab(2)).toBeFocused();
      await expect(
        panel.getByRole("columnheader", { name: "revenue" }),
      ).toBeVisible();
      const amount = await panel.getByRole("gridcell").innerText();
      expect(Number(amount)).toBeGreaterThan(0);
      if (process.env.QUARRY_SNAPSHOTS)
        await page.screenshot({
          animations: "disabled",
          path: "/tmp/quarry-multi-" + engine + ".png",
        });
      await button(work, "결과 내보내기").click();
      const dialog = page.getByRole("dialog", { name: "결과 내보내기" });
      // An export for one tab must never replay the confirmed batch.
      await expect(dialog.getByLabel("저장 범위")).toBeVisible();
      await expect(dialog.locator('option[value="all"]')).toHaveCount(0);
      await button(dialog, "CSV 저장").click();
      await expect(dialog).toHaveCount(0);
      expect(bridge.exports.at(-1).data).toBe(
        '\ufeff"revenue"\r\n"' + amount + '"',
      );
      await button(work, "JSON").click();
      await tab(3).click();
      await expect(panel.getByText("표시할 데이터가 없습니다.")).toBeVisible();
      await tab(3).press("Home");
      await expect(panel.locator(".chart")).toBeVisible();
      await tab(2).click();
      await expect(panel.locator(".jsonview pre")).toContainText("revenue");
      await run("SELECT 42 AS single_result;");
      await expect(work.getByRole("tab")).toHaveCount(0);
      await expect(work.getByRole("gridcell")).toHaveText("42");
    },
  );
}

test("MySQL · 빈 조회 탭과 배치 변경 건수를 분리", async ({ page }) => {
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = page.locator(".workspace:not([hidden])");
  await expect(work.locator(".result-count")).toContainText("100행");
  await button(work, "콘솔 열기").click();
  const editor = work.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+a");
  // A temporary table exists only in this single driver session.
  await page.keyboard.insertText(
    [
      "CREATE TEMPORARY TABLE quarry_tab_counts (n INT);",
      "INSERT INTO quarry_tab_counts VALUES (1),(2);",
      "SELECT n FROM quarry_tab_counts WHERE n > 2;",
      "SELECT n FROM quarry_tab_counts;",
    ].join("\n"),
  );
  await editor.press("ControlOrMeta+Enter");
  await button(page.getByRole("dialog"), "실행").click();
  await expect(work.locator(".result-count")).toHaveText("0행");
  await expect(work.locator(".result-foot")).toContainText("변경 2행");
  await work.getByRole("tab", { name: "결과 2" }).click();
  await expect(work.locator(".result-count")).toHaveText("2행");
  await expect(work.locator(".result-foot")).toContainText("변경 2행");
});

test("큰 JOIN과 결제 JSON · 결과 탭별 스크롤과 열 너비를 보존하고 새 실행에서 초기화", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = page.locator(".workspace:not([hidden])");
  await expect(work.locator(".result-count")).toContainText("100행");
  await button(work, "콘솔 열기").click();
  const editor = work.getByLabel("쿼리 편집기");
  const tabs = work.getByRole("tab");
  const grid = work.getByRole("grid");
  const run = async () => {
    await editor.press("ControlOrMeta+Enter");
    await button(page.getByRole("dialog"), "실행").click();
    await expect(tabs.first()).toHaveAttribute("aria-selected", "true");
  };
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    [
      "SELECT o.*,i.* FROM orders o JOIN order_items i ON o.id=i.order_id ORDER BY o.id,i.id;",
      "SELECT id, order_no AS invoice, customer_id FROM orders WHERE status='paid';",
      "SELECT customer_id, SUM(total_krw) revenue FROM orders GROUP BY customer_id;",
      ...Array.from(
        { length: 29 },
        (_, i) => "SELECT " + i + " AS field_" + i + ";",
      ),
    ].join("\n"),
  );
  await run();
  await expect(tabs).toHaveCount(32);
  await expect(tabs.nth(1)).toContainText("invoice");
  const firstHeader = grid.getByRole("columnheader").first();
  const initialWidth = (await firstHeader.boundingBox()).width;
  const handle = await firstHeader.locator(".resize-col").boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 10);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 65, handle.y + 10, {
    steps: 5,
  });
  await page.mouse.up();
  const width = (await firstHeader.boundingBox()).width;
  expect(width).toBeGreaterThan(initialWidth + 45);
  const pos = (item) => item.evaluate((el) => [el.scrollLeft, el.scrollTop]);
  await grid.getByRole("gridcell").first().click();
  await grid.press("ControlOrMeta+End");
  await expect(grid.locator(".current-cell")).toBeInViewport();
  const start = await pos(grid);
  expect(start[0]).toBeGreaterThan(300);
  expect(start[1]).toBeGreaterThan(2000);
  await tabs.nth(1).click();
  await button(work, "JSON").click();
  const json = work.locator(".jsonview");
  await json.evaluate((el) => (el.scrollTop = 1217));
  await tabs.nth(2).click();
  await button(work, "차트").click();
  const chart = work.locator(".chart");
  await chart.evaluate((el) => (el.scrollTop = 440));
  await tabs.first().click();
  await expect.poll(() => pos(grid)).toEqual(start);
  await expect(grid.locator(".current-cell")).toBeInViewport();
  expect((await firstHeader.boundingBox()).width).toBe(width);
  await tabs.nth(1).click();
  await expect.poll(() => pos(json)).toEqual([0, 1217]);
  await tabs.nth(2).click();
  await expect.poll(() => pos(chart)).toEqual([0, 440]);
  await tabs.nth(2).press("End");
  await expect(tabs.last()).toBeInViewport({ ratio: 1 });
  await run();
  await expect(tabs.first()).toBeInViewport({ ratio: 1 });
  await expect.poll(() => pos(grid)).toEqual([0, 0]);
  expect((await firstHeader.boundingBox()).width).toBe(initialWidth);
});

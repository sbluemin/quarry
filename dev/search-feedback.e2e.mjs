import { test, expect } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const work = (page) => page.locator(".workspace:not([hidden])");
async function connect(page, bridge, name) {
  await bridge.invoke("add_demos");
  await page.setViewportSize({ width: 1120, height: 720 });
  await page.goto("/");
  const tree = page.locator(".source-tree");
  await button(tree, name).click();
  return tree;
}
async function orders(page, bridge, engine) {
  const tree = await connect(page, bridge, engine);
  await button(tree, "orders").click();
  await expect(work(page).getByRole("grid")).toBeVisible();
}

test("MongoDB · current search match is visible inside a truncated document", async ({
  page,
  bridge,
}) => {
  await orders(page, bridge, "Local MongoDB");
  await page.keyboard.press("ControlOrMeta+f");
  const input = work(page).getByLabel("현재 페이지에서 찾기", { exact: true });
  await input.fill("김민서");
  const cell = work(page).locator(".current-cell");
  const mark = cell.locator("mark");
  await expect(mark).toHaveText("김민서");
  await expect(mark).toBeInViewport({ ratio: 1 });
  expect(
    await mark.evaluate((node) => {
      const outside = node.closest('[role="gridcell"]').getBoundingClientRect();
      const inside = node.getBoundingClientRect();
      return outside.left <= inside.left && inside.right <= outside.right;
    }),
  ).toBe(true);
  const row = await cell.getAttribute("data-grid-row");
  await input.press("Enter");
  await expect(cell).not.toHaveAttribute("data-grid-row", row);
  await expect(mark).toHaveText("김민서");
  await input.press("Escape");
  await expect(mark).toHaveCount(0);
});

for (const engine of ["Local MariaDB", "Local SQL Server"]) {
  test(
    engine +
      " · unknown field explanation, original error and precise correction",
    async ({ page, bridge, readClipboard }) => {
      await orders(page, bridge, engine);
      const workspace = work(page);
      await button(workspace, "콘솔 열기").click();
      const editor = workspace.getByLabel("쿼리 편집기");
      await editor.press("ControlOrMeta+a");
      await page.keyboard.insertText(
        "SELECT channel, SUM(total_amount) AS revenue\nFROM orders\nWHERE status = 'paid'\nGROUP BY channel;",
      );
      await editor.press("ControlOrMeta+Enter");
      const error = workspace.getByRole("alert");
      await expect(error).toContainText(
        "존재하지 않는 열입니다 · total_amount",
      );
      await error.locator("summary").click();
      await expect(error.locator("details > div")).toContainText(
        /Unknown column|Invalid column name/,
      );
      await button(workspace, "오류 복사").click();
      await expect
        .poll(readClipboard)
        .toBe(await error.locator("details > div").textContent());
      await button(workspace, "쿼리 수정").click();
      await expect(editor).toBeFocused();
      await expect
        .poll(() => page.evaluate(() => getSelection().toString()))
        .toBe("total_amount");
      await page.keyboard.insertText("total_krw");
      await editor.press("ControlOrMeta+Enter");
      await expect(workspace.locator(".result-count")).toHaveText("3행");
      await button(page, "실행 기록").click();
      await page.getByLabel("쿼리 검색", { exact: true }).fill("orders PAID");
      const matches = page
        .locator(".snippet-open code mark")
        .filter({ hasText: "paid" });
      await expect(matches).toHaveCount(2);
      for (const mark of await matches.all())
        await expect(mark).toBeInViewport({ ratio: 1 });
    },
  );
}

for (const engine of ["Local Redis", "Local Redis Cluster"]) {
  test(
    engine +
      " · SCAN drafts are visible, cancellable and applied only on submit",
    async ({ page, bridge }) => {
      const tree = await connect(page, bridge, engine);
      const input = tree.getByLabel("SCAN 패턴", { exact: true });
      const pending = tree.locator(".pattern-pending");
      const inventory = tree.locator('.leaf[title^="inventory:"]');
      const queue = tree.locator('.leaf[title^="queue:"]');
      await input.fill("inventory:*");
      await input.press("Enter");
      await expect(inventory.first()).toBeVisible();
      await expect(queue).toHaveCount(0);
      await input.fill("queue:*");
      await expect(pending).toContainText("미적용");
      await expect(inventory.first()).toBeVisible();
      await input.press("Escape");
      await expect(input).toHaveValue("inventory:*");
      await expect(pending).toHaveCount(0);
      await input.fill("queue:*");
      await input.press("Enter");
      await expect(pending).toHaveCount(0);
      await expect(queue.first()).toBeVisible();
      await expect(inventory).toHaveCount(0);
    },
  );
}

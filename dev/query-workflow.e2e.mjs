import { test, expect } from "./ui-fixture.mjs";
const button = (r, name) => r.getByRole("button", { name, exact: true });
const space = (page) => page.locator(".workspace:not([hidden])");
const activeEditor = (page) => space(page).getByLabel("쿼리 편집기");
async function openMySQL(page) {
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  await button(space(page), "콘솔 열기").click();
  return activeEditor(page);
}
async function replace(page, text) {
  const field = activeEditor(page);
  await field.focus();
  await field.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
}
async function execute(page, text) {
  await replace(page, text);
  await activeEditor(page).press("ControlOrMeta+Enter");
}
const sales = (status) =>
  "SELECT channel, COUNT(*) AS orders, SUM(total_krw) AS sales_krw\nFROM orders\nWHERE status = '" +
  status +
  "'\nGROUP BY channel\nORDER BY sales_krw DESC;";
test("실행 기록 · 비슷한 집계의 조건과 결과가 보이고 복사와 열기는 원문을 사용한다", async ({
  page,
  readClipboard,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await openMySQL(page);
  for (const [status, amount] of [
    ["paid", "2777900"],
    ["refunded", "1150800"],
    ["shipped", "1667500"],
  ]) {
    await execute(page, sales(status));
    await expect(
      space(page).getByRole("gridcell", { name: amount, exact: true }),
    ).toBeVisible();
  }
  await button(page, "실행 기록").click();
  const list = page.locator(".snippet");
  await expect(list).toHaveCount(3);
  const second = list.nth(1);
  await expect(second.locator(".snippet-open code .ell").last()).toContainText(
    "status = 'refunded'",
  );
  await expect(second).toContainText("3행");
  await second.hover();
  await button(second, "쿼리 복사").click();
  await expect.poll(readClipboard).toBe(sales("refunded"));
  await second.locator(".snippet-open").click();
  await expect(activeEditor(page)).toContainText("refunded");
  await expect(space(page).getByRole("grid")).toHaveCount(0);
});

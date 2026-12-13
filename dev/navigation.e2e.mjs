import { test, expect } from "./ui-fixture.mjs";
const button = (root, name) => root.getByRole("button", { name, exact: true });
const menu = (page, name) => page.getByRole("menuitem", { name });
async function orders(page) {
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = page.locator(".workspace:not([hidden])");
  await expect(
    work.getByRole("gridcell", { name: "Q-10001", exact: true }),
  ).toBeVisible();
  return work;
}

test("탭 정렬과 고정 · 일괄 닫기에서 미저장 작업 보호 및 복원", async ({
  page,
}) => {
  const work = await orders(page);
  const strip = page.locator(".tabstrip"),
    tree = page.locator(".source-tree");
  const tab = (name) => button(strip, name);
  const titles = strip.locator(".tab > button:first-child");
  await button(tree, "customers").click();
  await button(tree, "order_items").click();
  await tab("customers").press("Shift+F10");
  await expect(menu(page, "탭 고정")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(titles).toHaveText(["customers", "orders", "order_items"]);
  await expect(tab("customers 고정 해제")).toBeVisible();
  const first = await tab("orders").boundingBox();
  const last = await tab("order_items").boundingBox();
  await page.mouse.move(last.x + last.width / 2, last.y + 12);
  await page.mouse.down();
  await page.mouse.move(first.x + 5, first.y + 12, { steps: 8 });
  await page.mouse.up();
  await expect(titles).toHaveText(["customers", "order_items", "orders"]);
  const moved = await tab("order_items").boundingBox();
  const end = await tab("orders").boundingBox();
  await page.mouse.move(moved.x + 20, moved.y + 12);
  await page.mouse.down();
  await page.mouse.move(end.x + end.width, end.y + 12, { steps: 6 });
  await page.mouse.up();
  await expect(titles).toHaveText(["customers", "orders", "order_items"]);
  await button(page, "새 콘솔 열기").click();
  const editor = work.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText("SELECT 156 as draft");
  await expect(strip.locator(".dot")).toHaveCount(1);
  await tab("order_items").click({ button: "right" });
  await menu(page, "다른 탭 닫기").click();
  await expect(titles).toHaveText(["customers", "order_items", "콘솔 1"]);
  await page.keyboard.press("ControlOrMeta+Shift+t");
  await expect(strip.locator(".active")).toHaveText("orders");
  await expect(
    work.getByRole("gridcell", { name: "Q-10001", exact: true }),
  ).toBeVisible();
  await tab("콘솔 1").click();
  await expect(editor).toHaveText("SELECT 156 as draft");
  await tab("콘솔 1 닫기").click();
  await expect(page.getByRole("dialog", { name: "탭 닫기" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor).toHaveText("SELECT 156 as draft");
  await tab("customers").click({ button: "right" });
  await menu(page, "오른쪽 탭 닫기").click();
  await expect(titles).toHaveText(["customers", "콘솔 1"]);
  await tab("customers").press("Shift+F10");
  await page.keyboard.press("Escape");
  await expect(tab("customers")).toBeFocused();
  await tab("customers 고정 해제").click();
  await expect(tab("customers 닫기")).toHaveCount(1);
});

test("방금 닫은 콘솔 복구와 검색·복사는 명령을 재실행하지 않음", async ({
  page,
  context,
}) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const work = await orders(page);
  await button(work, "콘솔 열기").click();
  const editor = work.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+Enter");
  await expect(work.locator(".result-count")).toContainText("100행");
  await button(page, "실행 기록").click();
  const input = page.getByLabel("쿼리 검색", { exact: true });
  await input.fill("orders mysql SELECT");
  await input.press("ArrowDown");
  await expect(page.locator(".snippet-open")).toBeFocused();
  await button(page, "쿼리 복사").click();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(
    "orders",
  );
  await button(page, "콘솔 1 닫기").click();
  await button(page, "빠른 전환").click();
  const search = page.getByRole("combobox", { name: "탭, 쿼리 및 작업 찾기" });
  await search.fill("닫은 탭");
  await search.press("Enter");
  await expect(editor).toContainText("orders");
  await expect(work.getByRole("grid")).toHaveCount(0);
  await expect(page.locator(".snippet")).toHaveCount(1);
});

test("화면 전환 설정 · 시스템 동작 줄이기, 앱 설정 복원, 사이드바 너비", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await page.setViewportSize({ width: 1024, height: 680 });
  const work = await orders(page);
  await expect(work).toHaveCSS("animation-name", "surface-in");
  const resizer = page.getByRole("separator", { name: "사이드바 너비" });
  await resizer.press("ArrowRight");
  await expect(resizer).toHaveAttribute("aria-valuenow", "280");
  await resizer.dblclick();
  await expect(resizer).toHaveAttribute("aria-valuenow", "272");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(work).toHaveCSS("animation-name", "none");
  await expect(page.locator(".shell")).toHaveCSS("transition-duration", "0s");
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await button(page, "환경 설정").click();
  const settings = page.locator(".preferences");
  expect(
    await settings.evaluate((el) => el.scrollHeight - el.clientHeight),
  ).toBeLessThanOrEqual(1);
  await button(page, "동작 줄이기").click();
  await expect(page.getByRole("dialog")).toHaveCSS("animation-name", "none");
  await button(page, "완료").click();
  await page.reload();
  await expect(work).toHaveCSS("animation-name", "none");
  await button(page, "환경 설정").click();
  await expect(button(page, "동작 줄이기")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await button(page, "시스템 설정 따르기").click();
  await button(page, "완료").click();
  await expect(work).toHaveCSS("animation-name", "surface-in");
});

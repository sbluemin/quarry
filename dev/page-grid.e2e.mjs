import { test, expect } from "./ui-fixture.mjs";

async function orders(page, bridge) {
  await bridge.invoke("add_demos");
  await page.goto("/");
  const src = page
    .locator(".source")
    .filter({ hasText: "Local MySQL" })
    .first();
  await src.getByRole("button", { name: "Local MySQL", exact: true }).click();
  await src.getByTitle("orders", { exact: true }).click();
  const w = page.locator(".workspace:not([hidden])");
  await expect(w.getByRole("gridcell").first()).toBeVisible();
  return w;
}
async function open(page, bridge) {
  const w = await orders(page, bridge);
  await w.getByRole("button", { name: "콘솔 열기", exact: true }).click();
  const editor = w.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    "SELECT 'İstanbul-PAID' AS note, 'paid' AS payment, 'unpaid' AS invoice, 'paid' AS shipment UNION ALL SELECT 'refund', 'refund', 'PAID', 'sent';",
  );
  await editor.press("ControlOrMeta+Enter");
  const g = w.getByRole("grid");
  await g.getByText("İstanbul-PAID", { exact: true }).click();
  return { g, w, input: w.locator(".page-find input") };
}

test("선택한 두 열 안에서 현재 페이지의 값만 찾기", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const { g, w, input } = await open(page, bridge);
  await g.press("ArrowRight");
  await g.press("Shift+ArrowRight");
  await g.press("ControlOrMeta+f");
  const scope = w.getByRole("button", { name: "선택 열만" });
  await scope.click();
  await expect(input).toBeFocused();
  await expect(scope).toContainText("payment");
  await expect(scope).toContainText("invoice");
  await input.fill("paid");
  await input.press("Enter");

  await expect(w.locator(".page-find")).toContainText("2 / 3");
  await expect(g.locator("mark")).toHaveText("paid");
  await input.press("Enter");
  await expect(g.locator("mark")).toHaveText("PAID");
  await expect(g.locator(".current-cell")).toHaveAttribute(
    "data-grid-col",
    "2",
  );
  await w.getByTitle("셀 전체 일치", { exact: true }).click();
  await expect(w.locator(".page-find")).toContainText("1 / 2");
  await scope.click();
  await expect(w.locator(".page-find")).toContainText("1 / 3");
});

test("유니코드 원문에서 일치한 부분 강조", async ({ page, bridge }) => {
  const { g, input } = await open(page, bridge);
  await g.press("ControlOrMeta+f");
  await input.fill("paid");
  await expect(g.locator("mark")).toHaveText("PAID");
  await input.fill("İstanbul-");
  await expect(g.locator("mark")).toHaveText("İstanbul-");
  await input.fill(".*");
  await expect(g.locator("mark")).toHaveCount(0);
});

test("열 메뉴에서 지정한 열만 복사하고 표로 복귀", async ({
  page,
  bridge,
  readClipboard,
}) => {
  const { g, w } = await open(page, bridge);
  await g
    .getByRole("columnheader", { name: "payment" })
    .click({ button: "right" });
  await page.keyboard.press("ControlOrMeta+c");
  await expect(w.getByRole("menu")).toHaveCount(0);

  expect(await readClipboard()).toBe("paid\nrefund");
  await expect(g).toBeFocused();
  await g
    .getByRole("columnheader", { name: "invoice" })
    .click({ button: "right" });
  await w
    .getByRole("menuitem", { name: /이 열 복사/ })
    .click({ modifiers: ["Shift"] });
  expect(await readClipboard()).toBe("invoice\nunpaid\nPAID");
  await expect(g.locator(".current-cell")).toHaveText("İstanbul-PAID");
});

test("주문 번호 한 열로 제한한 뒤 페이지 이동과 일치 없음에도 범위 유지", async ({
  page,
  bridge,
}) => {
  const offsets = [];
  const invoke = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (args?.request?.action === "browse") offsets.push(args.request.offset);
    return invoke(cmd, args);
  };
  const w = await orders(page, bridge);
  await w.getByText("Q-10001", { exact: true }).click();
  await page.keyboard.press("ControlOrMeta+f");
  const scope = w.getByRole("button", { name: "선택 열만" });
  await scope.click();
  const input = w.locator(".page-find input");
  await expect(input).toBeFocused();
  await input.fill("Q-10");
  await input.press("Enter");
  await expect(w.locator(".current-cell")).toHaveText("Q-10002");
  await input.press("Alt+PageDown");
  await expect(w.locator(".current-cell")).toHaveText("Q-10101");
  await expect(scope).toHaveText("order_no");
  await input.fill("paid");
  await expect(w.locator(".page-find")).toContainText("일치 없음");
  await expect(w.locator(".current-cell")).toHaveCount(0);
  await scope.click();
  await expect(w.locator(".current-cell")).toHaveText("paid");
  expect(offsets).toEqual([0, 100]);
});

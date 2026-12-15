import { test, expect } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const cell = (root, name) => root.getByRole("gridcell", { name, exact: true });
const selected = (work) => work.locator(".current-cell");
const position = (work) => work.getByLabel("행 번호", { exact: true });
const range = (work) => work.locator(".result-foot b");

async function openOrders(page, bridge, name = "Local MySQL") {
  const requests = [];
  const invoke = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (args?.request?.action === "browse") requests.push(args.request);
    return invoke(cmd, args);
  };
  await bridge.invoke("add_demos");
  await page.goto("/");
  const tree = page.locator(".tree");
  await button(tree, name).click();
  await button(tree, "orders").click();
  const work = page.locator(".workspace:not([hidden])");
  await cell(work, "Q-10001").click();
  return { work, requests };
}

async function enterRow(work, n) {
  const field = position(work);
  await expect(field).toBeFocused();
  await field.fill(String(n));
  await field.press("Enter");
}

test.use({ viewport: { width: 1024, height: 680 } });

test("행 번호로 이동 · 현재 페이지는 추가 조회 없이, 없는 행은 위치와 입력 포커스 보존", async ({
  page,
  bridge,
}) => {
  const { work, requests } = await openOrders(page, bridge);
  await page.keyboard.press("ControlOrMeta+g");
  await enterRow(work, "1,00");
  await expect(work.getByRole("alert")).toContainText("행 번호");
  await enterRow(work, 95);
  await expect(selected(work)).toHaveText("Q-10095");
  await expect(selected(work)).toBeInViewport();
  await expect(work.getByRole("grid")).toBeFocused();
  await button(work, "행으로 이동 · 1 – 100").click();
  await enterRow(work, 256);
  await expect(selected(work)).toHaveText("Q-10256");
  await expect(selected(work)).toBeInViewport();
  await expect(range(work)).toHaveText("201 – 256");
  await page.keyboard.press("ControlOrMeta+g");
  await enterRow(work, 257);
  await expect(work.getByRole("alert")).toContainText("257번째");
  await enterRow(work, 401);
  await expect(work.getByRole("alert")).toContainText("401번째");
  await expect(position(work)).toBeFocused();
  await expect(selected(work)).toHaveText("Q-10256");
  await expect(selected(work)).toBeInViewport();
  await page.keyboard.press("Escape");
  await expect(work.getByRole("grid")).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await expect(selected(work)).toHaveText("Q-10255");
  await button(work, "이전 페이지").click();
  await expect(range(work)).toHaveText("101 – 200");
  expect(requests.map((r) => r.offset)).toEqual([0, 200, 400, 100]);
});

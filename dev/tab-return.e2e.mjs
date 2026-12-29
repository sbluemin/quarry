import { test, expect } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const active = (page) => page.locator(".workspace:not([hidden])");

test("두 연결의 주문 표와 조건을 구분하고 직전 탭의 셀과 쿼리 선택으로 복귀", async ({
  page,
  bridge,
}) => {
  const profiles = await bridge.invoke("add_demos");
  const calls = [];
  const invoke = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (cmd === "run" && ["browse", "execute"].includes(args.request.action))
      calls.push({ id: args.id, ...args.request });
    return invoke(cmd, args);
  };
  await page.goto("/");
  const work = active(page);
  const tabs = page.locator(".tabstrip .tab");
  const previous = button(page, "직전 탭으로 전환");
  for (const name of ["Local MySQL", "Local MariaDB"]) {
    const source = page.locator(".source").filter({ has: button(page, name) });
    await button(source, name).click();
    await button(source, "orders").click();
    await expect(work.locator(".result-count")).toHaveText("100행");
    const filter = work.getByLabel("필터 조건");
    await filter.fill("status = 'paid'");
    await filter.press("Alt+Enter");
    await expect(work.locator(".result-count")).toHaveText("70행");
  }
  await expect(tabs.locator(".tab-context")).toHaveText([
    "Local MySQL · 전체",
    "Local MySQL · status=paid",
    "Local MariaDB · 전체",
    "Local MariaDB · status=paid",
  ]);
  await expect(tabs.first()).toBeInViewport({ ratio: 0.99 });
  await expect(tabs.last()).toBeInViewport({ ratio: 0.99 });
  await expect
    .poll(() =>
      tabs
        .locator(".tab-label .ell")
        .evaluateAll((items) =>
          items.every((item) => item.clientWidth + 1 >= item.scrollWidth),
        ),
    )
    .toBe(true);

  await button(work, "콘솔 열기").click();
  await expect(tabs.last().locator(".tab-context")).toHaveText("Local MariaDB");
  const editor = work.getByLabel("쿼리 편집기");
  const query = "SELECT COUNT(*) AS n FROM orders WHERE status = 'paid'";
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(query);
  await editor.press("ControlOrMeta+a");
  const before = calls.length;
  await page.keyboard.press("ControlOrMeta+1");
  await work.getByRole("gridcell", { name: "Q-10001", exact: true }).click();
  await expect(previous).toHaveAttribute("title", /Local MariaDB.*콘솔 1/);
  await previous.click();
  await expect(editor).toBeFocused();
  await expect(work.getByRole("button", { name: /^선택 실행/ })).toBeVisible();
  await page.keyboard.press("ControlOrMeta+0");
  await expect(work.getByRole("grid")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(work.locator(".current-cell")).toHaveText("김민서");
  await page.keyboard.press("ControlOrMeta+0");
  await expect(editor).toBeFocused();
  expect(calls).toHaveLength(before);
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(
    work.getByRole("gridcell", { name: "70", exact: true }),
  ).toBeVisible();
  expect(calls.slice(before)).toEqual([
    expect.objectContaining({
      action: "execute",
      database: "quarry_demo",
      id: profiles.find((p) => p.engine === "mariadb").id,
      query,
    }),
  ]);
});

test("작은 창에서 탭을 탐색하고 메뉴 취소, 고정, 닫기 후에도 열린 탭으로만 왕복", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = active(page);
  await work.getByRole("gridcell", { name: "Q-10001", exact: true }).click();
  const previous = button(page, "직전 탭으로 전환");
  await expect(previous).toHaveCount(0);
  const strip = page.locator(".tabstrip");
  const tab = (name) => button(strip, name);
  for (let i = 0; i < 10; i++) await button(page, "새 콘솔 열기").click();
  await tab("콘솔 10").press("ArrowLeft");
  await expect(tab("콘솔 9")).toBeFocused();
  await expect(strip.locator(".active")).toHaveText("콘솔 10");
  await page.keyboard.press("Home");
  await expect(tab("orders")).toBeFocused();
  await expect(tab("orders")).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press("Shift+F10");
  await expect(page.getByRole("menuitem", { name: "탭 고정" })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(tab("orders")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(tab("콘솔 10")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(tab("orders")).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(work.getByRole("grid")).toBeFocused();
  await expect(previous).toHaveAttribute("title", /콘솔 10/);
  await tab("orders").press("Shift+F10");
  await page.keyboard.press("Enter");
  await expect(tab("orders 고정 해제")).toBeVisible();
  await page.keyboard.press("End");
  await expect(tab("콘솔 10")).toBeFocused();
  await tab("콘솔 10 닫기").click();
  await expect(previous).toHaveAttribute("title", /콘솔 9/);
  await page.keyboard.press("ControlOrMeta+0");
  await expect(tab("콘솔 9")).toHaveAttribute("aria-current", "page");
  await expect(work.getByLabel("쿼리 편집기")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+0");
  await expect(work.getByRole("grid")).toBeFocused();
  await expect(tab("orders")).toBeInViewport({ ratio: 0.99 });
});

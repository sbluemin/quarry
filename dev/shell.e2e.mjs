import { test, expect } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const orderCell = (page) =>
  page
    .locator(".workspace:not([hidden])")
    .getByRole("gridcell", { name: "Q-10001", exact: true });

async function openOrders(page) {
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  await expect(orderCell(page)).toBeVisible();
}

test("통합 제목 표시줄 · 최소 창에서 탭 스크롤, 사이드바 전환과 빠른 전환", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await openOrders(page);
  await button(page, "다크 테마로 전환").click();
  const bar = page.locator(".titlebar");
  const rail = page.locator(".rail");
  const sidebar = page.locator(".sidebar");
  const toggle = button(bar, "사이드바 표시 전환 (⌘B)");
  const add = button(bar, "새 콘솔 열기");
  const switcher = button(bar, "빠른 전환");
  const strip = bar.locator(".tabstrip");
  const current = strip.locator(".tab.active");
  await expect(bar).toHaveAttribute("data-tauri-drag-region", "deep");
  await expect(bar).toContainText("Quarry");
  const header = await bar.boundingBox();
  expect(header).toMatchObject({ x: 0, y: 0, width: 1024 });
  expect((await rail.boundingBox()).y).toBeCloseTo(header.height, 0);
  expect((await sidebar.boundingBox()).y).toBeCloseTo(header.height, 0);

  for (let i = 0; i < 10; i++) await add.click();
  await expect(strip.locator(".tab")).toHaveCount(11);
  await expect(current).toContainText("콘솔 10");
  expect(await strip.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
    true,
  );

  // Overflow belongs to the tab strip. The titlebar controls remain clickable.
  for (const expanded of [true, false, true]) {
    if (expanded) await expect(sidebar).toBeVisible();
    else await expect(sidebar).toBeHidden();
    await expect(current).toBeInViewport({ ratio: 0.98 });
    expect(
      await bar.evaluate((el) => el.scrollWidth - el.clientWidth),
    ).toBeLessThanOrEqual(1);
    const rects = [];
    for (const control of [toggle, strip, add, switcher]) {
      await expect(control).toBeInViewport({ ratio: 0.98 });
      rects.push(await control.boundingBox());
    }
    rects.sort((a, b) => a.x - b.x);
    for (let i = 1; i < rects.length; i++)
      expect(rects[i - 1].x + rects[i - 1].width).toBeLessThanOrEqual(
        rects[i].x + 1,
      );
    await toggle.click();
  }
  await expect(sidebar).toBeHidden();
  await switcher.click();
  const jump = page.getByRole("combobox", { name: "탭, 쿼리 및 작업 찾기" });
  await jump.fill("orders");
  await jump.press("Enter");
  await expect(current).toContainText("orders");
  await expect(orderCell(page)).toBeVisible();
  await toggle.click();
  await expect(sidebar).toBeVisible();
  await expect(current).toBeInViewport({ ratio: 0.98 });
  if (process.env.QUARRY_SNAPSHOTS) {
    await page.mouse.move(1, 1);
    await page.screenshot({
      path: "/tmp/quarry-shell-narrow.png",
      animations: "disabled",
    });
  }
  await button(strip, "콘솔 1").click();
  await expect(
    page.locator(".workspace:not([hidden]) .cm-editor"),
  ).toBeVisible();
  await button(strip, "콘솔 1 닫기").click();
  await expect(strip.locator(".tab")).toHaveCount(10);
});

// CSS may serialize translucent colors as rgb(), color() or color-mix().
const alpha = (locator) =>
  locator.evaluate((el) => {
    const ctx = document.createElement("canvas").getContext("2d");
    ctx.fillStyle = getComputedStyle(el).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    return ctx.getImageData(0, 0, 1, 1).data[3];
  });

test("상단과 왼쪽 셸 · 반투명 설정 복원, 테마 전환 및 불투명 작업 영역", async ({
  page,
}) => {
  await openOrders(page);
  const reduce = await page.evaluate(
    () => matchMedia("(prefers-reduced-transparency: reduce)").matches,
  );
  async function check(translucent) {
    for (const selector of [".titlebar", ".rail", ".sidebar"]) {
      const surface = page.locator(selector);
      await expect(surface).toBeVisible();
      await expect
        .poll(
          async () => {
            const value = await alpha(surface);
            return translucent && !reduce
              ? value > 0 && value < 255
              : value === 255;
          },
          { message: selector },
        )
        .toBe(true);
    }
    await expect(orderCell(page)).toBeVisible();
    expect(await alpha(orderCell(page))).toBe(255);
    await expect(page.locator(".workspace:not([hidden])")).toHaveCSS(
      "opacity",
      "1",
    );
  }
  async function setMode(before, after) {
    await button(page, "환경 설정").click();
    await expect(button(page, before)).toHaveAttribute("aria-pressed", "true");
    await button(page, after).click();
    await expect(button(page, after)).toHaveAttribute("aria-pressed", "true");
    await button(page, "완료").click();
  }
  await check(true);
  await button(page, "다크 테마로 전환").click();
  await check(true);
  await setMode("반투명", "불투명");
  await check(false);
  await page.reload();
  await check(false);
  await setMode("불투명", "반투명");
  await page.reload();
  await check(true);
  await button(page, "라이트 테마로 전환").click();
  await check(true);
  await button(page, "콘솔 열기").click();
  const editor = page.locator(".workspace:not([hidden]) .cm-editor");
  await expect(editor).toBeVisible();
  expect(await alpha(editor)).toBe(255);
});

test("시스템의 투명도 줄이기를 켜고 끄면 선택한 창 배경이 복원됨", async ({
  page,
  browserName,
}) => {
  test.skip(
    browserName !== "chromium",
    "OS transparency emulation requires CDP",
  );
  await openOrders(page);
  const protocol = await page.context().newCDPSession(page);
  for (const value of ["reduce", "no-preference"]) {
    await protocol.send("Emulation.setEmulatedMedia", {
      features: [{ name: "prefers-reduced-transparency", value }],
    });
    for (const selector of [".titlebar", ".rail", ".sidebar"]) {
      await expect
        .poll(async () => (await alpha(page.locator(selector))) === 255)
        .toBe(value === "reduce");
    }
    await button(page, "환경 설정").click();
    await expect(button(page, "반투명")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.locator(".reduce-transparency")).toBeVisible({
      visible: value === "reduce",
    });
    await button(page, "완료").click();
  }
});

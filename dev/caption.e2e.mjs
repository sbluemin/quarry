import { readFileSync } from "node:fs";
import { test, expect } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });

async function openShell(page, platform) {
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.addInitScript((platform) => {
    window.isTauri = true;
    Object.defineProperty(navigator, "platform", { value: platform });
    // Wait until all fixture scripts have run, before the app module starts.
    document.addEventListener(
      "readystatechange",
      () => {
        const api = window.__TAURI_INTERNALS__;
        const invoke = api.invoke;
        api.metadata = { currentWindow: { label: "main" } };
        window.caption = { maximized: false, commands: [] };
        api.invoke = async (cmd, args) => {
          if (cmd === "set_unsaved") return;
          if (!cmd.startsWith("plugin:window|")) return invoke(cmd, args);
          const action = cmd.split("|")[1];
          if (args.label !== "main") throw new Error("Unexpected window");
          if (action === "is_maximized") return window.caption.maximized;
          if (action === "toggle_maximize")
            window.caption.maximized = !window.caption.maximized;
          window.caption.commands.push(action);
        };
      },
      { once: true },
    );
  }, platform);
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  await expect(page.locator(".tab.active")).toContainText("orders");
}

test("Windows 창 모의 테스트 · 최소 너비에서 창 제어와 최대화 상태 동기화", async ({
  page,
}) => {
  await openShell(page, "Win32");
  const bar = page.locator('.shell[data-platform="windows"] .titlebar');
  const controls = bar.locator(".window-controls");
  await expect(button(bar, "사이드바 표시 전환 (Ctrl+B)")).toBeVisible();
  await expect(page.locator(".sidebar")).toContainText("Ctrl+K");
  await page.keyboard.press("Control+n");
  const connection = page.getByRole("dialog", { name: "새 연결" });
  await expect(connection).toContainText("Windows 자격 증명 관리자");
  await page.keyboard.press("Escape");
  await button(page.locator(".rail"), "사용 가이드").click();
  const guide = page.getByRole("dialog", { name: "Quarry 사용 가이드" });
  await expect(guide).toContainText("Ctrl+Shift+L");
  await expect(guide).toContainText("Ctrl+Enter");
  await expect(guide).toContainText("Alt+Enter");
  await expect(guide).toContainText("DB 바로가기");
  await expect(guide).not.toContainText(/⌘|⌥/);
  await page.keyboard.press("Escape");
  await expect(guide).toBeHidden();
  await expect(controls).toBeInViewport({ ratio: 1 });
  const area = await controls.boundingBox();
  expect(area.x + area.width).toBeCloseTo(1024, 0);
  for (const item of [
    page.locator(".sidebar"),
    bar.locator(".tab.active"),
    button(bar, "빠른 전환"),
  ]) {
    await expect(item).toBeInViewport({ ratio: 0.98 });
    const box = await item.boundingBox();
    expect(box.x + box.width).toBeLessThanOrEqual(area.x);
  }
  await button(controls, "최소화").click();
  await button(controls, "최대화").click();
  await button(controls, "이전 크기로 복원").click();
  await expect(button(controls, "최대화")).toBeVisible();
  // Simulate a maximize action from outside the app.
  await page.evaluate(() => {
    window.caption.maximized = true;
    window.dispatchEvent(new Event("resize"));
  });
  await expect(button(controls, "이전 크기로 복원")).toBeVisible();
  await button(controls, "닫기").click();
  expect(await page.evaluate(() => window.caption.commands)).toEqual([
    "minimize",
    "toggle_maximize",
    "toggle_maximize",
    "close",
  ]);
});

test("Windows 표 필터 모의 테스트 · Ctrl+L, Ctrl+J, Ctrl+Enter", async ({
  page,
}) => {
  await openShell(page, "Win32");
  const work = page.locator(".workspace:not([hidden])");
  await expect(work.getByRole("gridcell").first()).toBeVisible();
  await expect(button(work, "필터 어시스트")).toHaveAttribute(
    "title",
    /Ctrl\+J/,
  );
  await page.keyboard.press("Control+l");
  const field = work.getByLabel("필터 조건");
  await expect(field).toBeFocused();
  await field.press("Control+j");
  const list = work.getByRole("listbox", { name: "필터 제안" });
  await expect(list).toContainText("order_no");
  await expect(list).toBeInViewport({ ratio: 1 });
  await field.press("Tab");
  await expect(field).toHaveText("id");
  await page.keyboard.insertText(" = 1");
  await field.press("Control+Enter");
  await expect(work.locator(".result-count")).toHaveText("1행");
});

test("macOS 창 모의 테스트 · 기본 창 제어 버튼 여백과 로고 중심 정렬", async ({
  page,
}) => {
  await openShell(page, "MacIntel");
  const bar = page.locator('.shell[data-platform="macos"] .titlebar');
  await expect(bar.locator(".window-controls")).toHaveCount(0);
  const name = bar.getByText("Quarry", { exact: true });
  await expect(name).toBeVisible();
  const logo = bar.locator(".titlebar-brand img");
  expect((await logo.boundingBox()).x).toBeGreaterThanOrEqual(88);
  // tao 0.38 sizes the titlebar to button height + y. AppKit keeps its
  // native 9pt bottom inset on this Mac (14pt buttons, 32pt titlebar).
  const { app } = JSON.parse(
    readFileSync(
      new URL("../src-tauri/tauri.conf.json", import.meta.url),
      "utf8",
    ),
  );
  const buttonCenter = app.windows[0].trafficLightPosition.y + 14 / 2 - 9;
  for (const part of [bar, logo, name, bar.locator(".titlebar-brand button")]) {
    const { y, height } = await part.boundingBox();
    expect(Math.abs(y + height / 2 - buttonCenter)).toBeLessThanOrEqual(0.5);
  }
});

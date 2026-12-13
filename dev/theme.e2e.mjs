import { test, expect } from "./ui-fixture.mjs";

// microsoft/vscode · extensions/theme-defaults/themes/2026-{dark,light}.json
const reference = {
  dark: {
    shell: "#191a1b",
    panel: "#121314",
    text: "#bfbfbf",
    primary: "#297aa0",
    code: "#bbbebf",
    keyword: "#ff7b72",
  },
  light: {
    shell: "#fafafd",
    panel: "#ffffff",
    text: "#202020",
    primary: "#0069cc",
    code: "#202020",
    keyword: "#cf222e",
  },
};

function rgb(hex) {
  return (
    "rgb(" +
    hex
      .slice(1)
      .match(/../g)
      .map((pair) => parseInt(pair, 16))
      .join(", ") +
    ")"
  );
}

function hex(rgba) {
  return (
    "#" +
    rgba
      .slice(0, 3)
      .map((channel) => channel.toString(16).padStart(2, "0"))
      .join("")
  );
}

function luminance([r, g, b]) {
  const linear = (value) => {
    const s = value / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

test("Modern 2026 전환 · 창과 표, 편집기 색상 및 대비 · 재시작 후 복원", async ({
  page,
  bridge,
}) => {
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = page.locator(".workspace:not([hidden])");
  const cell = work.getByRole("gridcell", { name: "Q-10001", exact: true });
  const editor = work.locator(".quarry-editor");
  const run = work.locator(".console-actions button.primary");
  const button = (name) => page.getByRole("button", { name, exact: true });

  async function choose(label) {
    await button("환경 설정").click();
    await button(label).click();
    await expect(button(label)).toHaveAttribute("aria-pressed", "true");
    await button("완료").click();
  }

  async function snapshot(name) {
    if (!process.env.QUARRY_SNAPSHOTS) return;
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({
      path: "/tmp/quarry-modern-" + name + ".png",
      animations: "disabled",
    });
  }

  async function palette(theme, withEditor = false) {
    const expected = reference[theme];
    await expect(page.locator("html")).toHaveCSS("color-scheme", theme);
    await expect(cell).toBeVisible();
    // Keep the pointer away from rows to avoid measuring a hover highlight.
    await page.mouse.move(1, 1);
    if (withEditor) {
      // Wait for the run button's hover and theme transitions to finish.
      await expect(run).toHaveCSS("background-color", rgb(expected.primary));
      await expect(editor.locator(".query-keyword").first()).toHaveCSS(
        "color",
        rgb(expected.keyword),
      );
    }
    const surfaces = {
      rail: page.locator(".rail"),
      titlebar: page.locator(".titlebar"),
      sidebar: page.locator(".sidebar"),
      header: work.getByRole("columnheader").first(),
      cell,
      stripe: work.getByRole("gridcell", { name: "Q-10002", exact: true }),
      ...(withEditor && {
        editor,
        codeMirror: editor.locator(".cm-editor"),
        run,
      }),
    };
    const colors = {};
    for (const [name, locator] of Object.entries(surfaces)) {
      await expect(locator).toBeVisible();
      // Resolve rgb(), color(srgb …) and color-mix() to the same sRGB bytes.
      const { background, foreground } = await locator.evaluate((el) => {
        const ctx = document.createElement("canvas").getContext("2d");
        function pixel(color) {
          ctx.clearRect(0, 0, 1, 1);
          ctx.fillStyle = color;
          ctx.fillRect(0, 0, 1, 1);
          return Array.from(ctx.getImageData(0, 0, 1, 1).data);
        }
        const style = getComputedStyle(el);
        return {
          background: pixel(style.backgroundColor),
          foreground: pixel(style.color),
        };
      });
      expect(background[3], name).toBe(255);
      expect(foreground[3], name).toBe(255);
      const [low, high] = [luminance(background), luminance(foreground)].sort(
        (a, b) => a - b,
      );
      expect(
        (high + 0.05) / (low + 0.05),
        name + " contrast",
      ).toBeGreaterThanOrEqual(4.5);
      if (name === "cell") expect(hex(foreground)).toBe(expected.text);
      if (name === "codeMirror") expect(hex(foreground)).toBe(expected.code);
      colors[name] = hex(background);
    }
    expect(colors).toMatchObject({
      titlebar: expected.shell,
      sidebar: expected.shell,
      rail: expected.shell,
      cell: expected.panel,
      ...(withEditor && {
        editor: expected.panel,
        codeMirror: expected.panel,
      }),
    });
    expect(colors.stripe).not.toEqual(colors.cell);
    return colors;
  }

  await expect(cell).toBeVisible();
  // Measure the unblended palette. shell.e2e.mjs exercises translucent mode.
  await choose("불투명");
  await choose("Dark Modern 2026");
  const darkGrid = await palette("dark");
  await page.reload();
  expect(await palette("dark")).toEqual(darkGrid);
  await snapshot("dark-grid");
  // Simulate the style nonce that Tauri injects into the packaged HTML.
  await page.locator("#startup-theme").evaluate((style) => {
    style.nonce = "quarry-test";
  });
  await button("콘솔 열기").click();
  await expect(editor).toHaveAttribute("data-theme", "dark");
  await expect
    .poll(() =>
      page.evaluate(() =>
        Array.from(document.querySelectorAll("style:not(#startup-theme)")).some(
          (style) => style.nonce === "quarry-test",
        ),
      ),
    )
    .toBe(true);
  await expect(page.locator("body")).toHaveCSS("margin", "0px");
  const line = await editor.locator(".cm-line").first().boundingBox();
  const number = await editor
    .locator(".cm-lineNumbers .cm-activeLineGutter")
    .boundingBox();
  expect(Math.abs(line.y - number.y)).toBeLessThan(2);
  expect(number.x + number.width).toBeLessThanOrEqual(line.x);
  await run.click();
  const dark = await palette("dark", true);
  await snapshot("dark-console");
  const sql = await editor.locator(".cm-content").innerText();
  await choose("Light Modern 2026");
  await expect(page.locator(".tabstrip .tab")).toHaveCount(2);
  expect(await editor.locator(".cm-content").innerText()).toEqual(sql);
  await expect(editor).toHaveAttribute("data-theme", "light");
  const light = await palette("light", true);
  await snapshot("light-console");
  for (const name of Object.keys(dark)) {
    expect(light[name], name).not.toEqual(dark[name]);
  }
  await page.reload();
  const lightGrid = await palette("light");
  await snapshot("light-grid");
  await button("다크 테마로 전환").click();
  expect(await palette("dark")).toEqual(darkGrid);
  await button("라이트 테마로 전환").click();
  expect(await palette("light")).toEqual(lightGrid);
  expect(bridge.themes).toEqual([
    "light",
    "dark",
    "dark",
    "light",
    "light",
    "dark",
    "light",
  ]);
});

test("환경 설정 · 밝고 어두운 SQL 미리보기와 선택 상태", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.goto("/");
  await page.getByRole("button", { name: "환경 설정", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "환경 설정" });
  const light = dialog.getByRole("button", { name: "Light Modern 2026" });
  const dark = dialog.getByRole("button", { name: "Dark Modern 2026" });
  for (const selected of [light, dark]) {
    await selected.click();
    await expect(selected).toHaveAttribute("aria-pressed", "true");
    await expect(
      dialog.locator('.theme-selector button[aria-pressed="true"]'),
    ).toHaveCount(1);
    for (const [option, expected] of [
      [light, reference.light],
      [dark, reference.dark],
    ]) {
      await expect(option.locator("code")).toHaveCSS(
        "background-color",
        rgb(expected.panel),
      );
      await expect(option.locator("code b").first()).toHaveCSS(
        "color",
        rgb(expected.keyword),
      );
      await expect(option).toBeInViewport({ ratio: 1 });
    }
  }
  await expect(dialog.getByRole("button", { name: "완료" })).toBeInViewport({
    ratio: 1,
  });
  if (process.env.QUARRY_SNAPSHOTS) {
    await page.mouse.move(1, 1);
    await page.screenshot({
      path: "/tmp/quarry-modern-settings.png",
      animations: "disabled",
    });
  }
});

test("상태 5종 · 두 테마에서 셀 선택 전후 배지 대비 유지", async ({ page }) => {
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  const grid = page.getByRole("grid");
  const colorPair = (pill) =>
    pill.evaluate((el) => {
      const ctx = document
        .createElement("canvas")
        .getContext("2d", { willReadFrequently: true });
      return [
        getComputedStyle(el).color,
        getComputedStyle(el).backgroundColor,
      ].map((color) => {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 1, 1);
        return Array.from(ctx.getImageData(0, 0, 1, 1).data);
      });
    });
  for (const theme of ["Light", "Dark"]) {
    await page.getByRole("button", { name: "환경 설정" }).click();
    await page.getByRole("button", { name: theme + " Modern 2026" }).click();
    await page.getByRole("button", { name: "완료", exact: true }).click();
    for (const state of [
      "paid",
      "shipped",
      "delivered",
      "pending",
      "refunded",
    ]) {
      const pill = grid.locator(".pill").filter({ hasText: state }).first();
      await grid.getByRole("gridcell").first().click();
      const before = await colorPair(pill);
      await pill.click();
      await page.mouse.move(1, 1);
      const after = await colorPair(pill);
      expect(after).toEqual(before);
      expect(after[1][3]).toBe(255);
      const [dark, light] = after.map(luminance).sort((a, b) => a - b);
      expect((light + 0.05) / (dark + 0.05)).toBeGreaterThanOrEqual(4.5);
    }
  }
});

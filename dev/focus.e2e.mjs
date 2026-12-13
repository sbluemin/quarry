import { test, expect, buttonTab } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });

// Compare active and idle edges so shared grid separators and uniform
// keyboard focus rings remain valid, but a new one-sided accent does not.
const appearance = (locator) =>
  locator.evaluate((el) => {
    const style = getComputedStyle(el);
    const label = getComputedStyle(el.querySelector("button") ?? el);
    const edges = ["Top", "Right", "Bottom", "Left"].map((side) =>
      style["border" + side + "Width"] === "0px" ? "" : style["border" + side],
    );
    const bars = ["::before", "::after"].filter((pseudo) => {
      const part = getComputedStyle(el, pseudo);
      if (part.content === "none" || part.display === "none") return false;
      const w = parseFloat(part.width);
      const h = parseFloat(part.height);
      return Math.min(w, h) <= 4 && Math.max(w, h) >= 10;
    });
    // Inset shadows with a nonzero offset can paint an accent on one edge.
    const inset = style.boxShadow.split(/,(?![^()]*\))/).filter((shadow) => {
      if (!shadow.includes("inset")) return false;
      const offsets = shadow.match(/-?[\d.]+px/g) ?? [];
      return offsets.slice(0, 2).some((v) => parseFloat(v) !== 0);
    });
    return {
      background: style.backgroundColor,
      label: [label.color, label.fontWeight],
      edges,
      bars,
      inset,
    };
  });

function checkEdges(name, active, idle) {
  expect(active.bars, name).toEqual([]);
  expect(active.inset, name).toEqual([]);
  if (new Set(active.edges).size > 1)
    expect(active.edges, name).toEqual(idle.edges);
}

for (const theme of ["dark", "light"]) {
  test(`${theme} · 탭과 탐색기, 도구 모음 및 열 선택을 강조 띠 없이 표시`, async ({
    page,
    browserName,
  }) => {
    await page.goto("/");
    if (theme === "dark") await button(page, "다크 테마로 전환").click();
    await page.addStyleTag({ content: "* { transition: none !important }" });
    await expect(page.locator("html")).toHaveCSS("color-scheme", theme);
    const status = page.locator(".statusbar");
    const idleStatus = await appearance(status);
    await page.getByText("로컬 Docker 데모 열기").click();
    const work = page.locator(".workspace:not([hidden])");
    const cell = work.getByRole("gridcell", { name: "Q-10001", exact: true });
    await expect(cell).toBeVisible();
    await button(page.locator(".source-tree"), "order_items").click();
    await expect(page.locator(".tab.active")).toContainText("order_items");

    // Return to orders using just the keyboard, then move the active cell.
    const orders = button(page.locator(".tabstrip"), "orders");
    await orders.focus();
    await page.keyboard.press(buttonTab(browserName));
    await page.keyboard.press("Shift+" + buttonTab(browserName));
    await expect(orders).toBeFocused();
    await expect(orders).toHaveCSS("outline-style", "solid");
    await page.keyboard.press("Enter");
    await expect(orders).toHaveAttribute("aria-current", "page");
    await cell.click();
    await page.mouse.move(1, 1);
    await expect(work.getByRole("grid")).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(work.locator(".grid .g-head .in-range")).toHaveText(
      "customer",
    );
    await expect(work.locator(".grid .current-cell")).toHaveText("김민서");

    const pairs = [
      [page, ".tab.active", ".tab:not(.active)"],
      [page, ".treeline.active-source", ".source-row:not(.active-source)"],
      [page, ".rail .iconbtn.on", ".rail .iconbtn:not(.on)"],
      [page, ".leaf.chosen", ".leaf:not(.chosen)"],
      [
        work,
        ".toolrow .segments button.sel",
        ".toolrow .segments button:not(.sel)",
      ],
      [
        work,
        ".grid .g-head .in-range",
        ".grid [role=columnheader]:not(.in-range)",
      ],
    ];
    for (const [root, activeSelector, idleSelector] of pairs) {
      const active = await appearance(root.locator(activeSelector));
      const idle = await appearance(root.locator(idleSelector).first());
      checkEdges(activeSelector, active, idle);
      expect(active.background, activeSelector).not.toBe(idle.background);
      if (
        activeSelector === ".tab.active" ||
        activeSelector.includes(".segments")
      )
        expect(active.label, activeSelector).not.toEqual(idle.label);
    }
    checkEdges("statusbar", await appearance(status), idleStatus);
    const current = work.locator(".current-cell");
    const plain = await appearance(cell);
    checkEdges("current cell", await appearance(current), plain);
    await page.keyboard.press("Shift+ArrowLeft");
    const selected = work.locator('[role="gridcell"][aria-selected="true"]');
    await expect(selected).toHaveCount(2);
    await expect(current).toHaveText("Q-10001");
    const anchor = await appearance(selected.last());
    checkEdges("range", anchor, plain);
    expect((await appearance(current)).background).not.toBe(anchor.background);
    await page.keyboard.press("ArrowRight");
    await expect(current).toHaveText("김민서");
    if (process.env.QUARRY_SNAPSHOTS) {
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({
        path: `/tmp/quarry-focus-${theme}.png`,
        animations: "disabled",
      });
    }
  });
}

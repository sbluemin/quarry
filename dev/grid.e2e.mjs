import { test, expect } from "./ui-fixture.mjs";

test("customers · 내용 기준 열 너비, 창 크기 독립성, 드래그 후 자동 맞춤", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.goto("/");
  await page.getByRole("button", { name: "다크 테마로 전환" }).click();
  await page.getByText("로컬 Docker 데모 열기").click();
  await page
    .locator(".source-tree")
    .getByRole("button", { name: "customers", exact: true })
    .click();
  const grid = page.locator(".workspace:not([hidden])").getByRole("grid");
  const email = grid.getByRole("gridcell", { name: "shopper10@example.com" });
  await email.click();
  await page.evaluate(() => document.fonts.ready);
  const headers = grid.getByRole("columnheader");
  const widths = () =>
    headers.evaluateAll((els) => els.map((el) => el.offsetWidth));
  await expect(headers).toHaveText(["id", "name", "email", "city", "tier"]);
  const compact = await widths();
  expect(compact[0]).toBeLessThanOrEqual(80);
  expect(compact[2]).toBeLessThan(250);
  expect(compact[2]).toBeGreaterThan(
    Math.max(compact[0], compact[1], compact[3], compact[4]),
  );
  for (const width of [2200, 1440]) {
    await page.setViewportSize({ width, height: 880 });
    expect(await widths()).toEqual(compact);
    const issues = await grid.evaluate((root) => {
      const heads = [...root.querySelectorAll('[role="columnheader"]')];
      const cells = [...root.querySelectorAll('[role="gridcell"]')];
      return [...heads.map((h) => h.querySelector(".ell")), ...cells]
        .filter((el) => {
          if (el.scrollWidth > el.clientWidth + 1) return true;
          if (!el.hasAttribute("data-grid-col")) return false;
          const head =
            heads[Number(el.dataset.gridCol)].getBoundingClientRect();
          const cell = el.getBoundingClientRect();
          return (
            Math.abs(head.x - cell.x) > 1 ||
            Math.abs(head.width - cell.width) > 1
          );
        })
        .map((el) => el.textContent);
    });
    expect(issues).toEqual([]);
  }
  if (process.env.QUARRY_SNAPSHOTS) {
    await page.mouse.move(1, 1);
    await page.screenshot({
      path: "/tmp/quarry-customers-fit.png",
      animations: "disabled",
    });
  }

  const handle = headers.nth(2).locator(".resize-col");
  const { x, y, width, height } = await handle.boundingBox();
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 + 80, y + height / 2, { steps: 5 });
  await page.mouse.up();
  const resized = [...compact];
  resized[2] += 80;
  await expect.poll(widths).toEqual(resized);
  await handle.dblclick();
  await expect.poll(widths).toEqual(compact);
  await email.hover();
  await expect(email).not.toHaveAttribute("title");
  await page.mouse.move(x + width / 2, y + height / 2);
  await page.mouse.down();
  await page.mouse.move(x + width / 2 - 90, y + height / 2, { steps: 5 });
  await page.mouse.up();
  await email.hover();
  await expect(email).toHaveAttribute("title", "shopper10@example.com");
  await handle.dblclick();
  await email.hover();
  await expect(email).not.toHaveAttribute("title");
});

test("표 너비 · 사각 범위와 행 선택 · 복사 · 행 상세 검색", async ({
  page,
}) => {
  const { work, grid } = await openGrid(page);
  const selected = grid.locator("[role=gridcell][aria-selected=true]");
  const cell = (name) => grid.getByRole("gridcell", { name, exact: true });
  const copied = () => page.evaluate(() => window.copied);
  const first = cell("Q-10001");
  await expect(first).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  expect(
    await grid.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
  ).toBe(true);
  const dates = grid.getByRole("gridcell", {
    name: /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/,
  });
  await expect(dates.first()).toBeVisible();
  expect(
    await dates.evaluateAll((cells) =>
      cells.every((cell) => cell.scrollWidth <= cell.clientWidth),
    ),
  ).toBe(true);
  await first.click();
  await expect(grid).toBeFocused();
  await grid.press("Shift+ArrowDown");
  await grid.press("Shift+ArrowRight");
  await expect(selected).toHaveCount(4);
  await expect(
    work.getByRole("button", { name: "선택 항목 편집" }),
  ).toBeDisabled();
  await expect(
    work.getByRole("button", { name: "선택 항목 삭제" }),
  ).toBeDisabled();
  await grid.press("ControlOrMeta+c");
  const range = "Q-10001\t김민서\nQ-10002\t윤지후";
  await expect.poll(copied).toBe(range);
  await first.click({ button: "right" });
  await expect(page.getByRole("menu").getByText("이 값으로 필터")).toHaveCount(
    0,
  );
  await page.getByText("열 이름 포함 복사").click();
  await expect.poll(copied).toBe("order_no\tcustomer\n" + range);

  await grid.press("Escape");
  await expect(selected).toHaveCount(1);
  await first.click({ modifiers: ["Shift"] });
  await expect(selected).toHaveCount(4);
  await grid.getByRole("rowheader", { name: "1", exact: true }).click();
  await expect(selected).toHaveCount(
    await grid.getByRole("columnheader").count(),
  );
  await expect(
    work.getByRole("button", { name: "선택 항목 편집" }),
  ).toBeEnabled();

  await first.dragTo(
    grid
      .getByRole("row")
      .filter({ hasText: "Q-10002" })
      .getByRole("gridcell", { name: "윤지후", exact: true }),
  );
  await grid.press("ControlOrMeta+c");
  await expect.poll(copied).toBe(range);
  await grid.press("ControlOrMeta+a");
  await grid.press("ControlOrMeta+c");
  await expect.poll(async () => (await copied()).split("\n").length).toBe(100);

  await first.dblclick();
  const panel = work.locator(".inspector");
  await expect(panel.locator('[aria-current="true"] b')).toHaveText("order_no");
  const search = panel.getByRole("textbox");
  await search.fill("김민서");
  await expect(panel.locator("article section")).toHaveCount(1);
  await expect(panel.locator("b")).toHaveText("customer");
  await search.press("Escape");
  await expect(search).toHaveValue("");
  await search.press("Escape");
  await expect(panel).toHaveCount(0);
  await expect(grid).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(grid.locator(".current-cell")).toHaveText("김민서");

  await work.getByRole("button", { name: "차트", exact: true }).click();
  const chart = work.locator(".chart");
  await expect(chart.locator("header")).toContainText("비율");
  const shares = await chart.locator(".bar-line small").allTextContents();
  expect(shares.reduce((sum, n) => sum + parseFloat(n), 0)).toBeCloseTo(100, 0);
  await chart
    .getByRole("combobox", { name: "집계" })
    .selectOption({ label: "total_krw 합계" });
  await expect(chart.locator("header")).toContainText("total_krw 합계");
  await expect(chart.locator(".bar-line small")).toHaveCount(0);
});

test("콘솔 · 화면 밖 마지막 값까지 맞추고 가로 스크롤해도 머리글 정렬 유지", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = page.locator(".workspace:not([hidden])");
  await expect(work.getByRole("gridcell", { name: "Q-10001" })).toBeVisible();
  await work.getByRole("button", { name: "콘솔 열기", exact: true }).click();
  await work.getByLabel("최대 행 수").selectOption("250");
  const editor = work.getByLabel("쿼리 편집기");
  const fields = Array.from({ length: 32 }, (_, i) => "id AS n" + i);
  const longest = "마지막 주문 고객의 배송 요청 사항";
  fields.push(
    "CASE WHEN id=250 THEN '" + longest + "' ELSE '짧음' END AS note",
  );
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    "SELECT " + fields.join(", ") + " FROM orders ORDER BY id LIMIT 250",
  );
  await editor.press("ControlOrMeta+Enter");
  await expect(work.locator(".result-count")).toHaveText("250행");
  const grid = work.getByRole("grid");
  const header = grid.getByRole("columnheader").last();
  const width = await header.evaluate((el) => el.offsetWidth);
  await grid.getByRole("gridcell").first().click();
  await grid.press("ControlOrMeta+End");
  const last = grid.locator(".current-cell");
  await expect(last).toHaveText(longest);
  await expect(last).toBeInViewport({ ratio: 0.99 });
  expect(
    await last.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  expect((await last.boundingBox()).width).toBe(width);
  expect((await last.boundingBox()).x).toBeCloseTo(
    (await header.boundingBox()).x,
    0,
  );
});

async function openGrid(page) {
  // Check the text supplied to the clipboard without changing the OS clipboard.
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.copied = text;
        },
      },
    });
  });
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = page.locator(".workspace:not([hidden])");
  const grid = work.getByRole("grid");
  await expect(grid.getByRole("gridcell", { name: "Q-10001" })).toBeVisible();
  return { work, grid };
}

test("선택 범위 통계 · 숫자 개수와 합계 복사, 현재 페이지의 열 전체 선택", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const { work, grid } = await openGrid(page);
  await grid
    .getByRole("gridcell", { name: "120000", exact: true })
    .first()
    .click();
  await grid.press("Shift+ArrowDown");
  const trigger = work.getByTitle("선택 범위 통계");
  await expect(trigger).toContainText("2행 × 1열 선택");
  await expect(trigger).toContainText("합계 152,000");
  await trigger.click();
  const stats = work.getByRole("group", { name: "선택 범위 통계" });
  await expect(stats.getByRole("button", { name: "평균 복사" })).toContainText(
    "76,000",
  );
  await expect(stats).toBeInViewport({ ratio: 1 });
  await expect(
    stats.getByRole("button", { name: "선택 범위 복사" }),
  ).toBeInViewport({ ratio: 1 });
  if (process.env.QUARRY_SNAPSHOTS)
    await page.screenshot({ path: "/tmp/quarry-grid-stats.png" });
  await stats.getByRole("button", { name: "합계 복사" }).click();
  await expect.poll(() => page.evaluate(() => window.copied)).toBe("152000");
  await expect(stats).toBeHidden();

  await grid
    .getByRole("button", { name: "id", exact: true })
    .click({ modifiers: ["Shift"] });
  await expect(trigger).toContainText("100행 × 1열 선택");
  await expect(trigger).toContainText("합계 5,050");
  await expect(grid.locator(".sorted")).toHaveCount(0);
  await trigger.click();
  await expect(
    stats.getByRole("button", { name: "숫자 개수 복사" }),
  ).toContainText("100");
  await page.keyboard.press("Escape");
  await expect(stats).toBeHidden();
  await grid
    .getByRole("gridcell", { name: "Q-10001" })
    .click({ button: "right" });
  await page.keyboard.press("ArrowDown");
  await expect(
    page.getByRole("menu").getByText("열 이름 포함 복사"),
  ).toBeFocused();
  await page.getByRole("menu").getByText("이 열 선택").click();
  await expect(trigger).toContainText("100행 × 1열 선택");
  await expect(trigger).not.toContainText("합계");
  await grid.press("ControlOrMeta+c");
  await expect
    .poll(() => page.evaluate(() => window.copied.split("\n").at(-1)))
    .toBe("Q-10100");
  await grid.getByTitle(/현재 페이지 전체 선택/).click();
  await expect(trigger).toContainText("100행 × 9열 선택");
  await expect(trigger).toContainText("합계");
  expect(
    await work
      .locator(".result-foot")
      .evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await grid.press("ControlOrMeta+End");
  await expect(grid.locator(".current-cell")).toBeInViewport();
  await grid.press("Shift+F10");
  const menu = page.getByRole("menu");
  await expect(menu).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press("End");
  await expect(menu.getByRole("menuitem").last()).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(grid).toBeFocused();
});

test("셀 메뉴 · 마우스로 복사, 행 상세 열기와 필터 적용", async ({ page }) => {
  const { work, grid } = await openGrid(page);
  const menu = work.getByRole("menu", { name: "셀 작업" });
  const first = grid.getByRole("gridcell", { name: "Q-10001" });
  await first.click({ button: "right" });
  // On WebKit the grid can take focus between mousedown and click if the menu
  // is a descendant of the grid, dismissing it without executing the action.
  await expect(grid.getByRole("menu")).toHaveCount(0);
  await menu.getByRole("menuitem", { name: /값 복사/ }).click();
  await expect.poll(() => page.evaluate(() => window.copied)).toBe("Q-10001");
  await expect(grid).toBeFocused();
  for (const [key, expected] of [
    ["ControlOrMeta+Shift+c", "order_no\nQ-10001"],
    ["ControlOrMeta+c", "Q-10001"],
  ]) {
    await grid.press("Shift+F10");
    await expect(menu.getByRole("menuitem").first()).toBeFocused();
    await page.keyboard.press(key);
    await expect.poll(() => page.evaluate(() => window.copied)).toBe(expected);
    await expect(menu).toHaveCount(0);
    await expect(grid).toBeFocused();
  }
  await first.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "행 상세 보기" }).click();
  const detail = work.locator(".inspector");
  await expect(detail).toContainText("Q-10001");
  await detail.getByRole("button", { name: "상세 닫기" }).click();
  await first.click({ button: "right" });
  await menu.getByRole("menuitem", { name: "이 값으로 필터" }).click();
  await expect(work.locator(".result-count")).toHaveText("1행");
  await expect(first).toBeVisible();
  await expect(menu).toHaveCount(0);
});

test("행 상세 · 필드명이나 값으로 찾은 열에 이동해 바로 복사한다", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const { work, grid } = await openGrid(page);
  await grid.getByRole("gridcell", { name: "Q-10012" }).click();
  await page.keyboard.press("Enter");
  await expect(grid).toBeFocused();
  await page.keyboard.press("Enter");
  const panel = work.locator(".inspector");
  const search = panel.getByRole("textbox");
  await expect(search).toBeFocused();
  await page.keyboard.type("total");
  await page.keyboard.press("Enter");
  await expect(grid).toBeFocused();
  await expect(grid.locator(".current-cell")).toBeInViewport({ ratio: 0.99 });
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => page.evaluate(() => window.copied)).toBe("226500");
  await page.keyboard.press("ArrowDown");
  await expect(panel.locator("article pre")).toHaveText("12000");
  await page.keyboard.press("Enter");
  await page.keyboard.type("id");
  await page.keyboard.press("Enter");
  await expect(search).toBeFocused();
  await expect(grid.locator(".current-cell")).toHaveText("12000");
  await panel.getByRole("button", { name: "customer_id 셀로 이동" }).click();
  await expect(grid).toBeFocused();
  await expect(grid.locator(".current-cell")).toHaveText("25");
  await expect(grid.locator(".current-cell")).toBeInViewport({ ratio: 0.99 });
  await search.press("ControlOrMeta+f");
  await page.keyboard.insertText("Q-10013");
  await expect(search).toHaveValue("Q-10013");
  await search.press("Enter");
  await expect(grid.locator(".current-cell")).toHaveText("Q-10013");
});

test("행 상세 · 검색 조건 유지, 이전·다음 행 이동 및 긴 필드의 원문 복사", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const { work, grid } = await openGrid(page);
  await page.getByRole("button", { name: "다크 테마로 전환" }).click();
  await grid.getByRole("gridcell", { name: "Q-10001" }).dblclick();
  const inspector = work.locator(".inspector");
  const prev = inspector.getByRole("button", { name: "이전 행" });
  const next = inspector.getByRole("button", { name: "다음 행" });
  await expect(prev).toBeDisabled();
  await inspector.getByRole("textbox").fill("order_no");
  await next.click();
  await expect(inspector.getByRole("textbox")).toHaveValue("order_no");
  await expect(inspector.locator("article pre")).toHaveText("Q-10002");
  await expect(grid.locator(".current-cell")).toHaveText("Q-10002");
  await prev.click();
  await expect(inspector.locator("article pre")).toHaveText("Q-10001");
  await inspector.getByRole("button", { name: "상세 닫기" }).click();
  await expect(grid).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => page.evaluate(() => window.copied)).toBe("Q-10002");
  await grid
    .getByRole("gridcell", { name: "Web", exact: true })
    .first()
    .dblclick();
  await expect(inspector).toBeVisible();
  await expect(grid.locator(".current-cell")).toBeInViewport({ ratio: 0.99 });
  await inspector.getByRole("button", { name: "상세 닫기" }).click();
  await work.getByRole("button", { name: "콘솔 열기", exact: true }).click();
  const editor = work.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+a");
  const json = '{"z":9007199254740993,"a":1.2300}';
  await page.keyboard.insertText(
    `SELECT CONCAT(REPEAT('a', 600), '끝') AS note, '${json}' AS payload`,
  );
  await editor.press("ControlOrMeta+Enter");
  await expect(work.locator(".result-count")).toHaveText("1행");
  const current = work.getByRole("gridcell").first();
  await current.dblclick();
  await inspector.getByRole("textbox").fill("끝");
  await expect(inspector.locator("article mark")).toHaveText("끝");
  await inspector.getByRole("button", { name: "note 전체 보기" }).click();
  const full = page.getByRole("dialog", { name: "필드 전체 보기" });
  await expect(full.locator("pre")).toHaveText("a".repeat(600) + "끝");
  await expect(full.locator("mark")).toHaveText("끝");
  await expect(full.locator("mark")).toBeInViewport();
  await full.getByRole("button", { name: "줄 바꿈" }).click();
  await expect(full.locator("pre")).toHaveCSS("white-space", "pre");
  if (process.env.QUARRY_SNAPSHOTS)
    await page.screenshot({ path: "/tmp/quarry-grid-value.png" });
  await full.getByRole("button", { name: "원문 복사" }).click();
  await expect
    .poll(() => page.evaluate(() => window.copied))
    .toBe("a".repeat(600) + "끝");
  await page.keyboard.press("Escape");
  await expect(full).toBeHidden();
  await expect(
    inspector.getByRole("button", { name: "note 전체 보기" }),
  ).toBeFocused();
  await expect(inspector).toBeVisible();
  await inspector.getByRole("button", { name: "필드 검색 지우기" }).click();
  await inspector.getByRole("button", { name: "payload 전체 보기" }).click();
  await expect(full.locator("pre")).toHaveText(json);
  await expect(full.locator(".query-name")).toHaveText(['"z"', '"a"']);
  await page.keyboard.press("ControlOrMeta+f");
  await page.keyboard.type("00");
  const status = full.getByRole("status");
  await expect(status).toHaveText("1 / 2");
  await page.keyboard.press("Shift+Enter");
  await expect(status).toHaveText("2 / 2");
  await full.getByRole("button", { name: "JSON 정렬" }).click();
  await expect(status).toHaveText("2 / 2");
  await page.keyboard.press("ControlOrMeta+f");
  await page.keyboard.type("1.2300");
  await expect(full.locator("mark")).toHaveText("1.2300");
  await page.keyboard.press("Escape");
  await expect(full.getByRole("search")).toHaveCount(0);
  await expect(full.locator("pre")).toHaveText(
    '{\n  "z": 9007199254740993,\n  "a": 1.2300\n}',
  );
  await full.getByRole("button", { name: "원문 복사" }).click();
  await expect.poll(() => page.evaluate(() => window.copied)).toBe(json);
});

test("단일 열에서만 SQL IN 목록 복사 · 고객 ID로 다른 표 조회", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const { work, grid } = await openGrid(page);
  const filter = work.getByLabel("필터 조건");
  await filter.fill("status = 'paid' AND total_krw > 100000");
  await filter.press("Enter");
  await expect(work.locator(".result-count")).toHaveText("29행");
  await grid.locator('[data-grid-row="0"][data-grid-col="7"]').click();
  for (let i = 0; i < 6; i++) await grid.press("Shift+ArrowDown");
  await grid.press("Shift+ArrowLeft");
  await grid.press("Shift+F10");
  const menu = work.getByRole("menu");
  await expect(menu).toBeVisible();
  const list = menu.getByRole("menuitem", { name: "IN 목록 복사" });
  await expect(list).toHaveCount(0);
  await page.keyboard.press("Escape");
  await grid.press("Shift+ArrowRight");
  await grid.press("Shift+F10");
  await expect(menu).toBeInViewport({ ratio: 1 });
  await expect(list).toContainText("7개");
  await list.click();
  const ids = await page.evaluate(() => window.copied);
  expect(ids).toBe("IN (4, 18, 21, 22, 9, 30, 12)");
  await page.locator(".tree").getByTitle("customers", { exact: true }).click();
  await expect(work.getByRole("columnheader", { name: "tier" })).toBeVisible();
  await filter.fill("id " + ids);
  await filter.press("Enter");
  await expect(work.locator(".result-count")).toHaveText("7행");
  await expect(work.locator('[data-grid-col="0"]')).toHaveText([
    "4",
    "9",
    "12",
    "18",
    "21",
    "22",
    "30",
  ]);
});

import { expect, test } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });
async function openConsole(page) {
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = page.locator(".workspace:not([hidden])");
  await button(work, "콘솔 열기").click();
  const editor = work.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+Enter");
  await expect(work.locator(".result-count")).toHaveText("100행");
  return { work, editor };
}
const height = (locator) => locator.evaluate((el) => el.clientHeight);

test("콘솔 높이 조절 · 결과 확대, 찾기 종료 후 선택 영역과 편집 위치 복원", async ({
  page,
}) => {
  const { work, editor } = await openConsole(page);
  const split = work.getByRole("separator", { name: "편집기 높이 조절" });
  const pane = work.locator(".editorbox");
  const auto = await height(pane);
  expect(auto).toBeLessThan(240);
  await split.press("ArrowUp");
  await expect.poll(() => height(pane)).toBe(auto - 24);
  const rect = await split.boundingBox();
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2);
  await page.mouse.down();
  await page.mouse.move(rect.x + rect.width / 2, rect.y + rect.height / 2 + 40);
  await page.mouse.up();
  await expect.poll(() => height(pane)).toBe(auto + 16);
  const grid = work.getByRole("grid");
  const before = await height(grid);
  await editor.press("ControlOrMeta+a");
  await expect(work.getByText("선택 실행")).toBeVisible();
  for (const selector of [".results-bar", ".console-actions"]) {
    expect(
      await work
        .locator(selector)
        .evaluate((el) => el.scrollWidth - el.clientWidth),
      selector,
    ).toBeLessThanOrEqual(1);
  }
  await button(work, "결과 확대").click();
  await expect(grid).toBeFocused();
  await expect.poll(() => height(grid)).toBeGreaterThan(before + auto + 20);
  await expect(editor).toBeHidden();
  await page.keyboard.press("ControlOrMeta+f");
  const field = work.getByLabel("현재 페이지에서 찾기", { exact: true });
  await field.fill("Q-10091");
  await expect(work.locator(".current-cell")).toHaveText("Q-10091");
  await field.press("Escape");
  await expect(button(work, "편집기 복원")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(editor).toBeFocused();
  await expect(work.getByText("선택 실행")).toBeVisible();
  await expect.poll(() => height(grid)).toBe(before);
  await expect(work.locator(".current-cell")).toBeInViewport({ ratio: 0.99 });
  await expect.poll(() => height(pane)).toBe(auto + 16);
  await split.dblclick();
  await expect.poll(() => height(pane)).toBe(auto);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await button(work, "결과 확대").click();
  await expect.poll(() => height(work.locator(".console-pane"))).toBe(0);
  await expect(work.locator(".console-pane")).toHaveCSS(
    "transition-duration",
    "0s",
  );
  await button(work, "편집기 복원").click();
  await expect(editor).toBeFocused();
});

test("재실행 대기 중 이전 표 보호 · 오류 복구와 실행문 확인", async ({
  page,
  bridge,
}) => {
  const { work, editor } = await openConsole(page);
  const grid = work.getByRole("grid");
  const previous = await grid.elementHandle();
  await work.getByRole("gridcell", { name: "Q-10002", exact: true }).click();
  const invoke = bridge.invoke;
  let release;
  const delay = new Promise((resolve) => {
    release = resolve;
  });
  bridge.invoke = async (cmd, args) => {
    if (cmd === "run" && args.request.action === "execute") await delay;
    return invoke(cmd, args);
  };
  const split = work.getByRole("separator", { name: "편집기 높이 조절" });
  await split.press("End");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    "SELECT non_existing_order_identifier FROM orders;",
  );
  try {
    await editor.press("ControlOrMeta+Enter");
    await expect(work.locator(".run-clock")).toContainText("초");
    await expect(work.locator(".result-body")).toHaveAttribute("inert", "");
    await expect(work.locator(".result-body")).toHaveAttribute(
      "aria-busy",
      "true",
    );
    await expect(button(work, "대기 취소")).toBeEnabled();
    await expect(button(work, "결과 내보내기")).toBeDisabled();
    await expect(button(work, "결과 확대")).toBeDisabled();
    await expect(work.getByText("이전 실행 결과")).toBeVisible();
  } finally {
    release();
  }
  await expect(work.getByRole("alert")).toContainText(
    "non_existing_order_identifier",
  );
  await expect(work.locator(".current-cell")).toHaveText("Q-10002");
  expect(await previous.evaluate((el) => el.isConnected)).toBe(true);
  await expect(work.locator(".result-foot")).toHaveAttribute(
    "data-stale",
    "true",
  );
  expect(
    await work.evaluate((el) => el.scrollHeight - el.clientHeight),
  ).toBeLessThanOrEqual(1);
  await button(work, "실행문 보기").click();
  await expect(page.getByRole("dialog")).toContainText("OFFSET 0");
  await page.keyboard.press("Escape");
  await button(work, "쿼리 수정").click();
  await expect(editor).toBeFocused();
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText("SELECT 42 AS ok;");
  await editor.press("ControlOrMeta+Enter");
  await expect(
    work.getByRole("gridcell", { name: "42", exact: true }),
  ).toBeVisible();
  await expect(work.getByRole("alert")).toBeHidden();
  await expect(work.locator(".result-foot")).toHaveAttribute(
    "data-stale",
    "false",
  );
});

test("보기 전환 시 표와 JSON 스크롤, 차트 설정 유지 · 새 결과는 초기화", async ({
  page,
}) => {
  const { work, editor } = await openConsole(page);
  const grid = work.getByRole("grid");
  const json = work.locator(".jsonview");
  const chart = work.locator(".chart");
  await expect(json).toHaveCount(0);
  await expect(chart).toHaveCount(0);
  await grid.evaluate((el) => el.scrollTo(60, 1050));
  const scroll = (el) =>
    el.evaluate((node) => [node.scrollLeft, node.scrollTop]);
  await expect.poll(() => scroll(grid)).toEqual([60, 1050]);
  await button(work, "JSON").click();
  await json.evaluate((el) => el.scrollTo(0, 1750));
  await expect.poll(() => scroll(json)).toEqual([0, 1750]);
  await button(work, "차트").click();
  const group = chart.getByLabel("그룹");
  await group.selectOption({ label: "channel" });
  await button(work, "데이터").click();
  await expect.poll(() => scroll(grid)).toEqual([60, 1050]);
  await button(work, "JSON").click();
  await expect.poll(() => scroll(json)).toEqual([0, 1750]);
  await button(work, "차트").click();
  await expect(group.locator("option:checked")).toHaveText("channel");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText("SELECT 11 AS example;");
  await editor.press("ControlOrMeta+Enter");
  await expect(
    work.getByRole("gridcell", { name: "11", exact: true }),
  ).toBeVisible();
  await expect(json).toHaveCount(0);
  await expect(chart).toHaveCount(0);
  await expect.poll(() => scroll(grid)).toEqual([0, 0]);
});

test("확인 대기 중 편집해도 처음 실행한 명령과 행 제한으로 처리", async ({
  page,
  bridge,
}) => {
  const { work, editor } = await openConsole(page);
  const invoke = bridge.invoke;
  const sent = [];
  let release;
  const delay = new Promise((resolve) => {
    release = resolve;
  });
  // Exercise the app's confirmation round trip with a harmless read.
  bridge.invoke = async (cmd, args) => {
    if (cmd === "run" && args.request.action === "execute") {
      sent.push(args.request);
      if (!args.request.confirmed) {
        await delay;
        throw "QUARRY_CONFIRM_REQUIRED";
      }
    }
    return invoke(cmd, args);
  };
  try {
    await editor.press("ControlOrMeta+a");
    await page.keyboard.insertText("SELECT 7 AS original;");
    await editor.press("ControlOrMeta+Enter");
    await expect(button(work, "대기 취소")).toBeVisible();
    await editor.press("ControlOrMeta+a");
    await page.keyboard.insertText("SELECT 9 AS edited;");
    await work.getByLabel("최대 행 수").selectOption("25");
  } finally {
    release();
  }
  const modal = page.getByRole("dialog");
  await expect(modal.locator("pre")).toHaveText("SELECT 7 AS original;");
  await button(modal, "실행").click();
  // The previous page also contains a 7 and remains mounted during execution.
  await expect(work.locator(".result-count")).toHaveText("1행");
  await expect(
    work.getByRole("gridcell", { name: "7", exact: true }),
  ).toBeVisible();
  expect(sent.map((r) => [r.query, r.limit, r.confirmed])).toEqual([
    ["SELECT 7 AS original;", 100, false],
    ["SELECT 7 AS original;", 100, true],
  ]);
  await expect(work.getByText("이전 실행 결과")).toBeVisible();
  await expect(editor).toHaveText("SELECT 9 AS edited;");
  await button(work, "실행문 보기").click();
  await expect(modal.locator("pre")).toHaveText("SELECT 7 AS original;");
  await expect(modal).toContainText("최대 100행");
});

test("페이지 찾기 · 대소문자와 셀 전체 일치 조합, 이전·다음 이동", async ({
  page,
}) => {
  const { work, editor } = await openConsole(page);
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    "SELECT 'Quartz' AS item UNION ALL SELECT 'quartz' UNION ALL SELECT 'quartz-2';",
  );
  await editor.press("ControlOrMeta+Enter");
  await work.getByRole("gridcell", { name: "Quartz", exact: true }).click();
  await page.keyboard.press("ControlOrMeta+f");
  const search = work.getByRole("search");
  const field = search.getByRole("textbox");
  const status = search.getByRole("status");
  await field.fill("quartz");
  await expect(status).toHaveText("현재 3행 · 1 / 3");
  const exact = button(search, "셀 전체 일치");
  const sensitive = button(search, "대소문자 구분");
  await sensitive.click();
  await expect(status).toHaveText("현재 3행 · 1 / 2");
  await expect(sensitive).toHaveAttribute("aria-pressed", "true");
  await exact.click();
  await expect(status).toHaveText("현재 3행 · 1 / 1");
  await expect(work.locator(".current-cell")).toHaveText("quartz");
  await sensitive.click();
  await expect(status).toHaveText("현재 3행 · 1 / 2");
  await field.press("Shift+Enter");
  await expect(status).toHaveText("현재 3행 · 2 / 2");
  await field.press("Enter");
  await expect(work.locator(".current-cell")).toHaveText("Quartz");
  await field.fill("qua");
  await expect(status).toHaveText("현재 3행에서 일치 없음");
  expect(
    await search.evaluate((el) => el.scrollWidth - el.clientWidth),
  ).toBeLessThanOrEqual(1);
  await field.press("Escape");
  await expect(work.getByRole("grid")).toBeFocused();
});

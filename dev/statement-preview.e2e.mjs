import { expect, test } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });

async function openConsole(page, bridge, sql) {
  const sent = [],
    invoke = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (cmd === "run" && args.request.action === "execute")
      sent.push({ id: args.id, ...args.request });
    return invoke(cmd, args);
  };
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = page.locator(".workspace:not([hidden])");
  await button(work, "콘솔 열기").click();
  const editor = work.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(sql);
  return { work, editor, sent };
}

test("문장 실행 범위와 실제 요청이 일치하고 선택 실행 직후 같은 위치에서 편집한다", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const first = "SELECT 'a;b' AS label;";
  const second = "SELECT COUNT(*) AS n\nFROM orders;";
  const { work, editor, sent } = await openConsole(
    page,
    bridge,
    first + " SELECT 2;\n\n" + second,
  );
  const scope = work.locator(".statement-lines");
  const mark = editor.locator(".cm-current-statement");
  await expect(scope).toHaveText("3–4줄");
  await editor.press("ControlOrMeta+Home");
  await expect(scope).toHaveText("1줄");
  await expect
    .poll(() =>
      mark.evaluateAll((nodes) => nodes.map((n) => n.textContent).join("")),
    )
    .toBe(first);
  await button(work, "현재 문장 실행").click();
  await expect(work.getByRole("gridcell", { name: "a;b" })).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(scope).toBeEmpty();
  await expect(mark).toHaveCount(0);
  await page.keyboard.press("Alt+Enter");
  await expect(page.getByText(/SQL 문장을 찾지 못했습니다/)).toBeVisible();
  await page.keyboard.press("ArrowDown");
  await expect(scope).toHaveText("3–4줄");
  await button(work, "현재 문장 선택").click();
  await expect(mark).toHaveCount(0);
  await work.getByRole("button", { name: /^선택 실행/ }).click();
  await expect(
    work.getByRole("gridcell", { name: "256", exact: true }),
  ).toBeVisible();
  await expect(editor).toBeFocused();
  await page.keyboard.insertText("SELECT 8 AS replacement;");
  await expect(editor.locator(".cm-line")).toHaveText([
    first + " SELECT 2;",
    "",
    "SELECT 8 AS replacement;",
  ]);
  expect(sent.map((r) => [r.id, r.database, r.query])).toEqual([
    ["demo-13306", "quarry_demo", first],
    ["demo-13306", "quarry_demo", second],
  ]);
});

test("같은 SQL이 반복돼도 오류 표시와 F8, 쿼리 수정은 실패한 문장만 가리킨다", async ({
  page,
  bridge,
}) => {
  const bad = "SELECT totall_krw FROM orders ORDER BY order_no LIMIT 1;";
  const { work, editor, sent } = await openConsole(
    page,
    bridge,
    bad + "\n" + bad,
  );
  const problem = editor.locator(".cm-query-problem");
  await editor.press("Alt+Enter");
  await expect(work.getByRole("alert")).toContainText("totall_krw");
  await expect(problem).toHaveText("totall_krw");
  await expect
    .poll(() => page.evaluate(() => getSelection().isCollapsed))
    .toBe(true);
  await editor.press("ControlOrMeta+Home");
  await page.keyboard.insertText("-- 월말\n");
  const lines = editor.locator(".cm-line");
  await expect(lines.nth(2).locator(".cm-query-problem")).toHaveText(
    "totall_krw",
  );
  const selected = () => page.evaluate(() => getSelection().toString());
  await button(work, "쿼리 수정").click();
  await expect.poll(selected).toBe("totall_krw");
  await editor.press("ControlOrMeta+Home");
  await page.keyboard.press("F8");
  await expect.poll(selected).toBe("totall_krw");
  await page.keyboard.insertText("total_krw");
  await expect(problem).toHaveCount(0);
  await page.keyboard.press("F8");
  await expect.poll(selected).toBe("");
  const fixed = bad.replace("totall_krw", "total_krw");
  await expect(lines).toHaveText(["-- 월말", bad, fixed]);
  await page.keyboard.press("Alt+Enter");
  await expect(work.locator(".result-count")).toHaveText("1행");
  await expect(work.getByRole("alert")).toHaveCount(0);
  expect(sent.map((r) => r.query)).toEqual([bad, fixed]);
});

test("선택과 보조 커서가 섞여도 전체 쿼리로 범위를 넓히지 않는다", async ({
  page,
  bridge,
}) => {
  const first = "SELECT 555 AS n;",
    second = "SELECT 777 AS n;";
  const { work, editor, sent } = await openConsole(
    page,
    bridge,
    first + "\n" + second,
  );
  await editor.press("ControlOrMeta+Home");
  await editor.press("ControlOrMeta+Shift+l");
  const line = editor.locator(".cm-line").nth(1);
  await line.click({ position: { x: 86, y: 7 }, modifiers: ["ControlOrMeta"] });
  const run = work.getByRole("button", { name: /^선택 실행/ });
  await expect(run).toBeVisible();
  await editor.press("ControlOrMeta+Enter");
  await expect(page.getByText(/실행할 범위를 하나만 선택/)).toBeVisible();
  await run.click();
  await page.keyboard.press("Alt+Enter");
  await expect(work.locator(".statement-lines")).toBeEmpty();
  expect(sent).toHaveLength(0);
  await line.click();
  await editor.press("Alt+Enter");
  await expect(
    work.getByRole("gridcell", { name: "777", exact: true }),
  ).toBeVisible();
  expect(sent.map((r) => r.query)).toEqual([second]);
});

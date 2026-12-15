import { test, expect } from "./ui-fixture.mjs";
const active = (page) => page.locator(".workspace:not([hidden])");
const button = (where, name) =>
  where.getByRole("button", { name, exact: true });
const snap = async (page, kind) => {
  if (!process.env.QUARRY_SNAPSHOTS) return;
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({
    animations: "disabled",
    path: "/tmp/quarry-ux-" + kind + ".png",
  });
};
const dark = async (page) => {
  await page.goto("/");
  await button(page, "다크 테마로 전환").click();
};

test("주문 확인 · 현재 페이지에서 찾기 · 필터 그대로 콘솔로 · 실행문과 편집 중인 쿼리 구분", async ({
  page,
}) => {
  await dark(page);
  await snap(page, "home");
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = active(page);
  const cell = work.getByRole("gridcell", { name: "Q-10001", exact: true });
  await cell.click();
  await page.keyboard.press("ControlOrMeta+f");
  const field = work.getByLabel("현재 페이지에서 찾기", { exact: true });
  await field.fill("Q-10099");
  const selected = work.locator(".current-cell");
  await expect(selected).toHaveText("Q-10099");
  await expect(selected).toBeInViewport();
  await field.fill("윤지후");
  await field.press("Enter");
  await expect(selected).toHaveAttribute("data-grid-row", "31");
  await expect(selected).toBeInViewport();
  await field.press("Escape");
  await expect(work.getByRole("grid")).toBeFocused();
  await page.keyboard.press("ControlOrMeta+l");
  const filter = work.getByLabel("필터 조건");
  await expect(filter).toBeFocused();
  await filter.fill("status = 'paid' AND total_krw > 100000");
  await expect(work.getByText("미적용")).toBeVisible();
  await filter.press("Enter");
  await expect(work.locator(".result-count")).toHaveText("29행");
  await button(work, "total_krw").click();
  await expect(work.locator(".sorted")).toHaveText("total_krw");
  await work.getByLabel("페이지 행 수").selectOption("25");
  await button(work, "다음 페이지").click();
  await expect(work.locator(".result-foot b")).toHaveText("26 – 29");
  const orders = () =>
    work.locator('.body-row [data-grid-col="1"]').allTextContents();
  const before = await orders();
  await filter.fill("id = 2");
  await filter.press("Escape");
  await button(work, "콘솔 열기").click();
  const editor = work.getByLabel("쿼리 편집기");
  await expect(editor).toBeFocused();
  await expect(editor).toContainText("OFFSET 25");
  await editor.press("ControlOrMeta+Enter");
  await expect(work.locator(".result-count")).toHaveText("4행");
  expect(await orders()).toEqual(before);
  await snap(page, "handoff");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText("SELECT '다른 쿼리' AS example;");
  await expect(work.getByText("이전 실행 결과")).toBeVisible();
  await button(work, "실행문 보기").click();
  const preview = page.getByRole("dialog");
  await expect(preview).toContainText("status = 'paid'");
  await preview.press("Escape");
  await editor.press("ControlOrMeta+s");
  await page.getByLabel("쿼리 이름").fill("QA 샘플 조회");
  await button(page.getByRole("dialog"), "저장").click();
  await expect(page.locator(".tab.active")).toContainText("QA 샘플 조회");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText("SELECT 33 AS value;");
  await editor.press("ControlOrMeta+s");
  await button(page.getByRole("dialog"), "저장").click();
  await expect(page.locator(".snippet")).toHaveCount(1);
  await expect(page.locator(".snippet")).toContainText("SELECT 33");
  await page.keyboard.press("ControlOrMeta+1");
  await expect(work.getByLabel("필터 조건")).toBeVisible();
  await page.keyboard.press("ControlOrMeta+p");
  const jump = page.getByRole("combobox", { name: "탭, 쿼리 및 작업 찾기" });
  await expect(jump).toBeFocused();
  await jump.fill("QA");
  await snap(page, "jump");
  await jump.press("Enter");
  await expect(work.locator(".cm-content")).toContainText("SELECT 33");
  await expect(page.locator(".tabstrip .tab")).toHaveCount(2);
  await page.reload();
  await button(page, "저장한 쿼리").click();
  await page.locator(".snippet b").click();
  await expect(work.locator(".cm-content")).toHaveText("SELECT 33 AS value;");
});

test("최소 창 · 시작부터 좁은 표와 쿼리, 오류 복구", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await dark(page);
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = active(page);
  await expect(work.locator(".result-count")).toHaveText("100행");
  const filter = work.getByLabel("필터 조건");
  await filter.fill("id = -1");
  await filter.press("Enter");
  await button(work, "조건 지우고 다시 조회").click();
  await expect(work.locator(".result-count")).toHaveText("100행");
  await filter.fill("status =");
  await filter.press("Enter");
  await expect(work.getByRole("alert")).toBeVisible();
  await button(work, "필터 해제").click();
  await expect(work.locator(".result-count")).toHaveText("100행");
  await work.getByRole("gridcell", { name: "Q-10001", exact: true }).dblclick();
  await expect(work.locator(".inspector")).toBeVisible();
  await snap(page, "small");
  await button(work, "상세 닫기").click();
  for (const selector of [
    ".worktop",
    ".toolrow",
    ".result-foot",
    ".filter",
    ".statusbar",
  ]) {
    expect(
      await page
        .locator(selector)
        .first()
        .evaluate((el) => el.scrollWidth - el.clientWidth),
      selector,
    ).toBeLessThanOrEqual(1);
  }
  await button(work, "콘솔 열기").click();
  await work.getByRole("button", { name: /^전체 실행/ }).click();
  await expect(work.locator(".result-count")).toHaveText("100행");
  await snap(page, "small-editor");
});

test("SQL 편집기 · 따옴표 속 세미콜론 구별 및 명시적 선택 실행", async ({
  page,
  bridge,
}) => {
  const runs = [];
  const invoke = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (cmd === "run" && args.request.action === "execute")
      runs.push(args.request.query);
    return invoke(cmd, args);
  };
  await dark(page);
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = active(page);
  await button(work, "콘솔 열기").click();
  const editor = work.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    "SELECT 1;\nSELECT 'a;b' AS literal;\nSELECT 3;",
  );
  await editor.press("ArrowUp");
  await button(work, "현재 문장 선택").click();
  await expect(button(work, "현재 문장 선택")).toBeEnabled();
  expect(runs).toEqual([]);
  await editor.press("ControlOrMeta+Enter");
  await expect(work.getByRole("gridcell", { name: "a;b" })).toBeVisible();
  expect(runs).toEqual(["SELECT 'a;b' AS literal;"]);
  await editor.locator(".cm-line").nth(2).click();
  await editor.press("ControlOrMeta+Shift+l");
  await expect(work.getByText("선택 실행")).toBeVisible();
  await editor.press("ControlOrMeta+Enter");
  await expect.poll(() => runs.at(-1)).toBe("SELECT 3;");
  await expect(
    work.getByRole("gridcell", { name: "3", exact: true }),
  ).toBeVisible();
});

for (const engine of [
  "mariadb",
  "sqlserver",
  "postgresql",
  "mongodb",
  "redis",
  "redisCluster",
]) {
  test(
    engine + " · 표에서 가져온 조회 명령 실행 및 결과 일치",
    async ({ page, bridge }) => {
      const profiles = await bridge.invoke("add_demos");
      const profile = profiles.find((p) => p.engine === engine);
      await dark(page);
      const tree = page.locator(".source-tree");
      await button(tree, profile.name).click();
      const redis = engine.startsWith("redis");
      const mongo = engine === "mongodb";
      if (redis) {
        const scan = tree.getByPlaceholder(/SCAN/);
        await scan.fill("inventory:SKU-104");
        await scan.press("Enter");
        await tree
          .locator(".leaf")
          .filter({ hasText: "inventory:SKU-104" })
          .click();
      } else {
        await button(
          tree,
          engine === "postgresql" ? "public.orders" : "orders",
        ).click();
      }
      const work = active(page);
      await expect(work.getByRole("gridcell").first()).toBeVisible();
      if (!redis) {
        const field = work.getByLabel("필터 조건");
        await field.fill(mongo ? '{"status":"paid"}' : "status = 'paid'");
        await field.press("Enter");
        await expect(work.getByText("적용됨")).toBeVisible();
        await button(work, mongo ? "orderNo" : "order_no").click();
        await work.getByLabel("페이지 행 수").selectOption("25");
        await button(work, "다음 페이지").click();
        await expect(work.locator(".result-foot b")).toContainText("26");
      }
      // JSON covers the entire page, including off-screen virtualized rows.
      const values = async () => {
        await button(work, "JSON").click();
        return JSON.parse(await work.locator(".jsonview pre").innerText());
      };
      const before = await values();
      expect(before.length).toBeGreaterThan(0);
      await button(work, "콘솔 열기").click();
      const editor = work.getByLabel("쿼리 편집기");
      await expect(editor).toContainText(redis ? "HSCAN" : "paid");
      await editor.press("ControlOrMeta+Enter");
      await expect(work.getByRole("gridcell").first()).toBeVisible();
      expect(await values()).toEqual(before);
      await button(work, "데이터").click();
      if (redis)
        await expect(work.locator(".result-foot")).toContainText("커서");
      await snap(page, engine);
    },
  );
}

test("SQL 문장 선택 · 끝 공백과 줄 끝 주석, 도구 위치와 실제 실행 범위", async ({
  page,
  bridge,
}) => {
  const calls = [];
  const invoke = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (cmd === "run" && args.request.action === "execute")
      calls.push(args.request.query);
    return invoke(cmd, args);
  };
  await page.setViewportSize({ width: 1024, height: 680 });
  await dark(page);
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = active(page);
  await button(work, "콘솔 열기").click();
  const input = work.getByLabel("쿼리 편집기");
  const first = "SELECT 'first;line' AS marker;";
  const second = "SELECT COUNT(*) AS total FROM orders;";
  const fill = async (text) => {
    await input.press("ControlOrMeta+a");
    await page.keyboard.insertText(text);
  };
  await fill(first + " -- 앞 문장\n" + second + "\n\n ");
  const assist = button(work, "쿼리 어시스트");
  await expect(work.getByText("전체 실행")).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  const x = (await assist.boundingBox()).x;
  await input.press("ControlOrMeta+Shift+l");
  await expect(work.getByText("선택 실행")).toBeVisible();
  expect(Math.abs((await assist.boundingBox()).x - x)).toBeLessThan(1);
  expect(calls).toEqual([]);
  await input.press("ControlOrMeta+Enter");
  await expect(
    work.getByRole("gridcell", { name: "256", exact: true }),
  ).toBeVisible();
  expect(calls).toEqual([second]);
  await fill(first + " -- 앞 문장\n" + second);
  await input.press("ArrowUp");
  await input.press("End");
  await button(work, "현재 문장 선택").click();
  await work.getByRole("button", { name: /^선택 실행/ }).click();
  await expect(
    work.getByRole("gridcell", { name: "first;line" }),
  ).toBeVisible();
  expect(calls).toEqual([second, first]);
  await fill("-- 메모만 있는 콘솔");
  await input.press("ControlOrMeta+Shift+l");
  await expect(page.getByText(/SQL 문장을 찾지 못했습니다/)).toBeVisible();
  expect(calls).toHaveLength(2);
});

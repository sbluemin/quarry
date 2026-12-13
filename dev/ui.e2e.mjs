import { test, expect } from "./ui-fixture.mjs";
const snap = async (page, name) => {
  if (process.env.QUARRY_SNAPSHOTS)
    await page.screenshot({ path: "/tmp/quarry-" + name + ".png" });
};
test("시작 · 표 · 정렬 · 차트 · CSV 및 JSON 내보내기 · 연결 설정", async ({
  page,
  bridge,
}) => {
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = page.locator(".workspace:not([hidden])");
  const first = work.getByRole("gridcell", { name: "Q-10001", exact: true });
  await expect(first).toBeVisible();
  await page.evaluate(() => document.fonts.ready);
  await snap(page, "grid");
  await first.dblclick();
  await expect(work.locator(".inspector")).toContainText("Q-10001");
  await snap(page, "inspect");
  await work.getByRole("button", { name: "상세 닫기" }).click();
  await work.getByRole("button", { name: "total_krw", exact: true }).click();
  await expect(work.locator(".sorted")).toHaveText("total_krw");
  await work.getByRole("button", { name: "차트", exact: true }).click();
  await expect(work.locator(".chart article")).toContainText("paid");
  await snap(page, "chart");
  const scope = page.getByLabel("저장 범위");
  await work.getByRole("button", { name: "내보내기", exact: true }).click();
  await expect(scope).toHaveValue("chart");
  await page.getByText("JSON 저장").click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const groups = JSON.parse(bridge.exports.at(-1).data);
  expect(groups.map((group) => group.status)).toContain("paid");
  expect(groups.reduce((sum, group) => sum + group["행 수"], 0)).toBe(100);
  for (const format of ["csv", "json"]) {
    await work.getByRole("button", { name: "내보내기", exact: true }).click();
    await scope.selectOption("page");
    await page.getByText(format.toUpperCase() + " 저장").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(bridge.exports.at(-1).data).toContain("order_no");
  }
  const rows = JSON.parse(bridge.exports.at(-1).data);
  expect(rows.length).toBe(100);
  expect(rows[0].total_krw).toBeLessThanOrEqual(rows[99].total_krw);
  await work.getByText("콘솔 열기").click();
  await work.getByRole("button", { name: /^전체 실행/ }).click();
  await expect(work.locator(".result-count")).toContainText("100행");
  await snap(page, "editor");
  await work.getByRole("button", { name: /쿼리 저장/ }).click();
  await page.getByLabel("쿼리 이름").fill("주문 현황");
  await page.getByRole("button", { name: "저장", exact: true }).click();
  await expect(page.locator(".snippet")).toContainText("주문 현황");
  await page.getByRole("button", { name: "환경 설정" }).click();
  await page
    .getByRole("button", { name: "Dark Modern 2026", exact: true })
    .click();
  await page.getByText("완료").click();
  await page.setViewportSize({ width: 1024, height: 680 });
  await snap(page, "dark");
  await page.getByRole("button", { name: "데이터 소스", exact: true }).click();
  await page
    .getByRole("button", { name: "연결 추가", exact: true })
    .first()
    .click();
  await expect(page.getByRole("dialog")).toBeVisible();
  await snap(page, "connection");
  expect(errors).toEqual([]);
});

test("셀 필터 · 읽기 전용 차단 · 탭 닫기 보호", async ({ page }) => {
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = page.locator(".workspace:not([hidden])");
  await work
    .getByRole("gridcell", { name: "Q-10001", exact: true })
    .click({ button: "right" });
  await page.getByText("이 값으로 필터").click();
  await expect(work.locator(".result-count")).toHaveText("1행");
  await expect(work.getByLabel("필터 조건")).toContainText("Q-10001");
  await page
    .locator(".statusbar")
    .getByRole("button", { name: "읽기 / 쓰기" })
    .click();
  const dialog = page.getByRole("dialog");
  await dialog.getByText("연결 테스트").click();
  await expect(dialog.getByRole("status")).toContainText(/8\.4/);
  await dialog.getByLabel("읽기 전용").check();
  await dialog.getByText("저장", { exact: true }).click();
  await expect(work.getByText("행 추가")).toHaveCount(0);
  await work.getByText("콘솔 열기").click();
  const editor = work.getByLabel("쿼리 편집기");
  await editor.focus();
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText("UPDATE products SET stock=stock WHERE 1=0");
  await editor.press("ControlOrMeta+Enter");
  await expect(work.getByRole("alert")).toContainText("읽기 전용");
  await page.locator(".tab.active .iconbtn").click();
  await expect(dialog).toContainText("저장하지 않은 변경");
  await dialog.getByText("저장하지 않고 닫기").click();
  await expect(work.locator(".result-count")).toHaveText("1행");
});

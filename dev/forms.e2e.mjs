import { test, expect } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const dialog = (page, name) => page.getByRole("dialog", { name, exact: true });

test("연결 설정 · 오류 위치, 포트 복구와 취소 보호", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.goto("/");
  await button(page, "연결 추가").first().click();
  const setup = dialog(page, "새 연결");
  const port = setup.getByLabel("포트", { exact: true });
  const host = setup.getByLabel("호스트", { exact: true });

  // Both invalid endpoints are caught locally. Neither is sent to the driver.
  await host.fill("localhost:13306");
  await button(setup, "연결 테스트").click();
  await expect(host).toBeFocused();
  await expect(host).toHaveAttribute("aria-invalid", "true");
  await expect(setup.getByRole("alert")).toContainText("서버 주소");
  await host.fill("localhost");
  await port.fill("65536");
  await button(setup, "저장").click();
  await expect(port).toBeFocused();
  await expect(setup.getByRole("alert")).toContainText("65535");
  await button(setup, "원래대로").click();
  await expect(host).toHaveValue("127.0.0.1");
  await expect(port).toHaveValue("3306");
  await expect(setup.getByRole("alert")).toHaveCount(0);

  await button(setup, "MongoDB").click();
  await expect(port).toHaveValue("27017");
  await expect(setup.getByLabel("인증 DB")).toHaveValue("admin");
  await expect(setup.locator("form")).toHaveAttribute("data-unsaved", "false");
  await host.fill("db.local");
  await expect(setup.locator("form")).toHaveAttribute("data-unsaved", "true");
  await page.keyboard.press("Escape");
  const discard = dialog(page, "연결 설정 닫기");
  await button(discard, "취소").click();
  await expect(port).toHaveValue("27017");
  await button(setup, "취소").click();
  await button(discard, "변경 버리기").click();
  await expect(setup).toBeHidden();
});

test("새 연결 · 엔진과 색상 그룹을 한 번씩 거쳐 PostgreSQL 호스트로 이동", async ({
  page,
  browserName,
}) => {
  await page.goto("/");
  const key = (value) => page.keyboard.press(value);
  const next = () => key(browserName === "webkit" ? "Alt+Tab" : "Tab");
  await button(page, "연결 추가").first().click();
  const setup = dialog(page, "새 연결");
  const pg = button(setup, "PostgreSQL");
  await pg.click();
  await expect(setup.getByLabel("포트", { exact: true })).toHaveValue("5432");
  await expect(pg).toBeFocused();
  await key("ArrowRight");
  await expect(button(setup, "Redis")).toBeFocused();
  await expect(pg).toHaveAttribute("aria-pressed", "true");
  await key("ArrowLeft");
  await key("Enter");
  await next();
  await expect(setup.getByLabel("연결 이름")).toBeFocused();
  await next();
  await expect(button(setup, "청록")).toBeFocused();
  await key("ArrowRight");
  await expect(button(setup, "파랑")).toHaveAttribute("aria-pressed", "true");
  await key("ArrowLeft");
  await next();
  await expect(setup.getByLabel("호스트", { exact: true })).toBeFocused();
  await key("Escape");
  await expect(setup).toBeHidden();
});

test("행 편집 · 열 이름 검색, 저장 전 변경 비교와 열별 되돌리기", async ({
  page,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = page.locator(".workspace:not([hidden])");
  await work.getByRole("gridcell", { name: "Q-10001", exact: true }).click();
  await button(work, "선택 항목 편집").click();
  const edit = dialog(page, "행 수정");
  await edit.getByLabel("열 이름 검색").fill("status");
  const status = edit.getByRole("textbox", { name: "status", exact: true });
  await expect(status).toHaveValue("paid");
  await status.fill("처리 예정");
  await button(edit, "변경 비교").click();
  const review = edit.getByRole("region", { name: "변경 미리 보기" });
  await expect(review.locator("pre")).toHaveText(['"paid"', '"처리 예정"']);
  if (process.env.QUARRY_SNAPSHOTS)
    await page.screenshot({ path: "/tmp/quarry-compare.png" });
  await button(edit, "편집으로").click();
  await button(edit, "취소").click();
  await button(dialog(page, "편집 닫기"), "취소").click();
  await expect(status).toHaveValue("처리 예정");
  await button(edit, "status 되돌리기").click();
  await expect(status).toHaveValue("paid");
  await expect(status).toBeFocused();
  expect(
    await status.evaluate((e) =>
      e.value.slice(e.selectionStart, e.selectionEnd),
    ),
  ).toBe("paid");
  await expect(button(edit, "변경 저장")).toBeDisabled();
  await button(edit, "취소").click();
  await expect(edit).toBeHidden();
});

test("연결 편집 · 저장하지 않은 쿼리가 있는 연결의 삭제와 대상 변경 방지", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  const work = page.locator(".workspace:not([hidden])");
  await button(work, "콘솔 열기").click();
  const editor = work.getByLabel("쿼리 편집기");
  await editor.focus();
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText("SELECT 7 AS draft;");
  await page
    .locator(".statusbar")
    .getByRole("button", { name: "읽기 / 쓰기" })
    .click();
  const setup = dialog(page, "연결 편집");
  await button(setup, "연결 삭제").click();
  await expect(setup.getByRole("alert")).toContainText("저장하지 않은 쿼리");
  await setup.getByLabel("기본 데이터베이스").fill("other");
  await expect(button(setup, "저장")).toBeDisabled();
  await button(setup, "원래대로").click();
  await setup.getByLabel("읽기 전용").check();
  await button(setup, "저장").click();
  await expect(setup).toBeHidden();
  await expect(editor).toHaveText("SELECT 7 AS draft;");
});

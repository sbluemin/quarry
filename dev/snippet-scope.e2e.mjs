import { test, expect } from "./ui-fixture.mjs";
const button = (root, name) => root.getByRole("button", { name, exact: true });
const editor = (page) =>
  page.locator(".workspace:not([hidden])").getByLabel("쿼리 편집기");
async function replace(page, query) {
  await editor(page).press("ControlOrMeta+a");
  await page.keyboard.insertText(query);
}
for (const theme of ["light", "dark"])
  test(
    "기록과 저장본 범위 " + theme,
    async ({ page, readClipboard, bridge }) => {
      await page.setViewportSize(
        theme === "light"
          ? { width: 1024, height: 680 }
          : { width: 1480, height: 940 },
      );
      await page.addInitScript((t) => {
        localStorage.setItem("theme", JSON.stringify(t));
        localStorage.setItem("reduceMotion", "true");
      }, theme);
      const invoke = bridge.invoke;
      let error,
        runs = 0;
      bridge.invoke = async (cmd, args) => {
        if (cmd !== "run" || args.request.action !== "execute")
          return invoke(cmd, args);
        runs++;
        try {
          return await invoke(cmd, args);
        } catch (e) {
          error = String(e);
          throw e;
        }
      };
      await page.goto("/");
      await page.getByText("로컬 Docker 데모 열기").click();
      await button(
        page.locator(".workspace:not([hidden])"),
        "콘솔 열기",
      ).click();
      if (theme === "light")
        await page
          .getByRole("separator", { name: "사이드바 너비" })
          .press("Home");
      const rows = page.locator(".snippet");
      for (const [i, query] of [
        "SELECT '실패' AS status",
        "SELECT missing_col FROM orders",
        "SELECT 23 AS total",
      ].entries()) {
        if (i === 1) await editor(page).press("ControlOrMeta+t");
        await replace(page, query);
        if (i < 2) {
          await editor(page).press("ControlOrMeta+s");
          const modal = page.getByRole("dialog");
          await modal
            .getByLabel("쿼리 이름")
            .fill(i ? "주문 점검" : "상태 점검");
          await button(modal, "저장").click();
          await expect(rows).toHaveCount(i + 1);
        }
        await editor(page).press("ControlOrMeta+Enter");
        if (i === 1)
          await expect(
            page.locator(".workspace:not([hidden]) [role=alert]"),
          ).toContainText("missing_col");
        else
          await expect(
            page.locator(".workspace:not([hidden]) .result-count"),
          ).toHaveText("1행");
      }
      await expect(rows.first()).toContainText("저장본");
      const saved = page.getByLabel("저장본 범위");
      await saved.selectOption("수정 중");
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText("missing_col");
      await replace(page, "SELECT missing_col FROM orders");
      await expect(rows).toHaveCount(0);
      await replace(page, "SELECT 23 AS total");
      await expect(rows).toHaveCount(1);
      await rows.locator(".snippet-open").click();
      await expect(editor(page)).toHaveText("SELECT missing_col FROM orders");
      await expect(rows).toHaveCount(1);
      await saved.selectOption("전체");
      await expect(rows).toHaveCount(2);
      await button(page, "실행 기록").click();
      await expect(rows).toHaveCount(3);
      const scope = page.getByLabel("실행 결과", { exact: true });
      await scope.selectOption("실패");
      await expect(rows).toHaveCount(1);
      await rows.hover();
      await button(rows, "오류 원문 복사").click();
      await expect.poll(readClipboard).toBe(error);
      expect(error).toContain("missing_col");
      expect(runs).toBe(3);
      await scope.selectOption("성공");
      await expect(rows).toHaveCount(2);
      const search = page.getByLabel("쿼리 검색", { exact: true });
      await search.fill("실패");
      await expect(rows).toHaveCount(1);
      await expect(rows).toContainText("AS status");
      await button(page, "검색 결과 삭제").click();
      const modal = page.getByRole("dialog");
      await expect(modal).toContainText("성공 · ‘실패’ 검색 결과 1개만");
      await button(modal, "1개 삭제").click();
      await expect(rows).toHaveCount(0);
      await search.clear();
      await scope.selectOption("전체");
      await expect(rows).toHaveCount(2);
      await button(page, "되돌리기").click();
      await expect(rows).toHaveCount(3);
      await scope.selectOption("대기 취소");
      await expect(rows).toHaveCount(0);
      await replace(page, "SELECT SLEEP(2)");
      await editor(page).press("ControlOrMeta+Enter");
      await button(
        page.locator(".workspace:not([hidden])"),
        "대기 취소",
      ).click();
      await expect(rows.locator(".run-issue")).toHaveText("대기 취소");
      await expect(button(rows, "오류 원문 복사")).toHaveCount(0);
    },
  );

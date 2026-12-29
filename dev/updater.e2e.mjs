import { test, expect } from "./ui-fixture.mjs";

const button = (where, name) =>
  where.getByRole("button", { name, exact: true });
const dialog = (page) =>
  page.getByRole("dialog", { name: "소프트웨어 업데이트" });
const install = (page) => button(dialog(page), "업데이트 후 다시 시작");
const offer = { version: "1.10.0", size: 15938355 };

// Only the update commands are simulated. No release API or installer is
// called by UI tests, including on machines with a local signing key.
async function start(page, answer = offer, automatic = false) {
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.addInitScript(
    ({ answer, automatic }) => {
      window.isTauri = true;
      if (localStorage.getItem("updates.automatic") === null)
        localStorage.setItem("updates.automatic", JSON.stringify(automatic));
      document.addEventListener(
        "readystatechange",
        () => {
          const api = window.__TAURI_INTERNALS__;
          const invoke = api.invoke;
          const state = (window.qaUpdate = { answer, calls: [], requests: [] });
          let receiver,
            index = 0;
          api.transformCallback = (fn) => {
            receiver = fn;
            index = 0;
            return 55;
          };
          api.unregisterCallback = () => {};
          state.send = (message) => receiver({ index: index++, message });
          api.invoke = async (cmd, args) => {
            if (cmd === "set_unsaved") return;
            if (
              ![
                "check_update",
                "install_update",
                "cancel_update",
                "open_release",
              ].includes(cmd)
            )
              return invoke(cmd, args);
            state.calls.push(cmd);
            if (cmd === "check_update") {
              if (typeof state.answer === "string") throw state.answer;
              return state.answer;
            }
            if (cmd === "install_update") {
              state.requests.push({
                version: args.version,
                keys: Object.keys(args).sort(),
              });
              state.send({ stage: "downloading", percent: 36 });
              return new Promise((_, reject) => {
                state.fail = reject;
              });
            }
            if (cmd === "cancel_update") state.fail("cancelled");
          };
        },
        { once: true },
      );
    },
    { answer, automatic },
  );
  await page.goto("/");
  await expect(page.getByText("로컬 Docker 데모 열기")).toBeVisible();
}
async function manual(page) {
  await button(page, "환경 설정").click();
  await button(page, "업데이트 확인").click();
}

test("자동 확인은 아이콘만 표시하고 동의 후에만 다운로드하며 설정을 유지한다", async ({
  page,
}) => {
  await start(page, offer, true);
  const badge = button(page, "Quarry 1.10.0 업데이트");
  await expect(badge).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await badge.click();
  const modal = dialog(page);
  await expect(modal).toContainText("15.2 MB");
  await expect(modal).toContainText("설치 시 이 앱의 MCP 연결이 모두 끊어집니다");
  await expect(install(page)).toBeEnabled();
  await modal.getByRole("checkbox").uncheck();
  await button(modal, "GitHub 릴리스").click();
  await button(modal, "나중에").click();
  await expect(badge).toBeFocused();
  expect(await page.evaluate(() => window.qaUpdate.calls)).toEqual([
    "check_update",
    "open_release",
  ]);
  await page.reload();
  await expect(page.getByText("로컬 Docker 데모 열기")).toBeVisible();
  await page.waitForTimeout(3300);
  expect(await page.evaluate(() => window.qaUpdate.calls)).toEqual([]);
  await manual(page);
  await expect(install(page)).toBeVisible();
  await expect(modal.getByRole("checkbox")).not.toBeChecked();
  await page.keyboard.press("Escape");
  await expect(button(page, "1.10.0 업데이트")).toBeFocused();
});

test("빠른 전환에서 수동 확인하고 네트워크 오류를 재시도해 최신 상태를 확인한다", async ({
  page,
}) => {
  await start(page, "network");
  await page.keyboard.press("ControlOrMeta+p");
  await page.locator(".switcher input").fill("업데이트 확인");
  await page.keyboard.press("Enter");
  const modal = dialog(page);
  await expect(modal).toContainText("네트워크");
  await page.evaluate(() => (window.qaUpdate.answer = null));
  await button(modal, "다시 확인").click();
  await expect(modal).toContainText("최신 버전입니다");
  await expect(install(page)).toHaveCount(0);
  await button(modal, "확인").click();
  await expect(modal).toHaveCount(0);
  expect(await page.evaluate(() => window.qaUpdate.calls)).toEqual([
    "check_update",
    "check_update",
  ]);
});

test("취소, 변경된 릴리스, 잘못된 서명, 설치 도중의 닫기 동작을 구분한다", async ({
  page,
}) => {
  await start(page);
  await button(page, "다크 테마로 전환").click();
  await manual(page);
  const modal = dialog(page);
  await install(page).click();
  await expect(modal).toContainText("36%");
  await button(modal, "다운로드 취소").click();
  await expect(install(page)).toBeEnabled();
  for (const [reason, hint] of [
    ["inUse", "다른 Quarry 창"],
    ["changed", "최신 릴리스가 변경"],
    ["invalid", "파일을 검증할 수 없어"],
  ]) {
    await install(page).click();
    await expect(modal).toContainText("36%");
    await page.evaluate((reason) => window.qaUpdate.fail(reason), reason);
    await expect(modal).toContainText(hint);
    await expect(install(page)).toHaveCount(0);
    await button(modal, "다시 확인").click();
  }
  await install(page).click();
  for (const [stage, text] of [
    ["verifying", "서명 확인 중"],
    ["installing", "다시 시작하는 중"],
  ]) {
    await page.evaluate((stage) => window.qaUpdate.send({ stage }), stage);
    await expect(modal).toContainText(text);
    await page.keyboard.press("Escape");
    await expect(modal).toContainText(text);
    await expect(button(modal, "닫기")).toBeDisabled();
  }
  const requests = await page.evaluate(() => window.qaUpdate.requests);
  expect(requests).toEqual(
    Array(5).fill({ version: offer.version, keys: ["progress", "version"] }),
  );
  await page.evaluate(() => window.qaUpdate.fail("install"));
  await expect(modal).toContainText("설치 폴더");
});

test("저장하지 않은 SQL이 다른 탭에 있어도 업데이트로 덮지 않는다", async ({
  page,
}) => {
  await start(page);
  await page.getByText("로컬 Docker 데모 열기").click();
  await expect(page.locator(".tab.active")).toContainText("orders");
  await page.keyboard.press("ControlOrMeta+t");
  const editor = page
    .locator(".workspace:not([hidden])")
    .getByLabel("쿼리 편집기");
  await expect(editor).toBeFocused();
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText("SELECT 1234;");
  await page.keyboard.press("ControlOrMeta+1");
  await expect(page.locator(".tab.active")).toContainText("orders");
  await manual(page);
  await expect(install(page)).toBeDisabled();
  await expect(dialog(page)).toContainText("저장하지 않은 변경");
  await button(dialog(page), "나중에").click();
  await button(page, "완료").click();
  await page.keyboard.press("ControlOrMeta+2");
  await expect(editor).toContainText("SELECT 1234;");
  expect(await page.evaluate(() => window.qaUpdate.requests)).toEqual([]);
});

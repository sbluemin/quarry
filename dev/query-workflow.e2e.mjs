import { test, expect } from "./ui-fixture.mjs";
const button = (r, name) => r.getByRole("button", { name, exact: true });
const space = (page) => page.locator(".workspace:not([hidden])");
const activeEditor = (page) => space(page).getByLabel("쿼리 편집기");
async function openMySQL(page) {
  await page.goto("/");
  await page.getByText("로컬 Docker 데모 열기").click();
  await button(space(page), "콘솔 열기").click();
  return activeEditor(page);
}
async function replace(page, text) {
  const field = activeEditor(page);
  await field.focus();
  await field.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
}
async function execute(page, text) {
  await replace(page, text);
  await activeEditor(page).press("ControlOrMeta+Enter");
}
const sales = (status) =>
  "SELECT channel, COUNT(*) AS orders, SUM(total_krw) AS sales_krw\nFROM orders\nWHERE status = '" +
  status +
  "'\nGROUP BY channel\nORDER BY sales_krw DESC;";
test("실행 기록 · 비슷한 집계의 조건과 결과가 보이고 복사와 열기는 원문을 사용한다", async ({
  page,
  readClipboard,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  await openMySQL(page);
  for (const [status, amount] of [
    ["paid", "2777900"],
    ["refunded", "1150800"],
    ["shipped", "1667500"],
  ]) {
    await execute(page, sales(status));
    await expect(
      space(page).getByRole("gridcell", { name: amount, exact: true }),
    ).toBeVisible();
  }
  await button(page, "실행 기록").click();
  const list = page.locator(".snippet");
  await expect(list).toHaveCount(3);
  const second = list.nth(1);
  await expect(second.locator(".snippet-open code .ell").last()).toContainText(
    "status = 'refunded'",
  );
  await expect(second).toContainText("3행");
  await second.hover();
  await button(second, "쿼리 복사").click();
  await expect.poll(readClipboard).toBe(sales("refunded"));
  await second.locator(".snippet-open").click();
  await expect(activeEditor(page)).toContainText("refunded");
  await expect(space(page).getByRole("grid")).toHaveCount(0);
});

test("실패한 명령은 자동 실행 없이 다시 열고 오류 위치에서 수정한다", async ({
  page,
  bridge,
}) => {
  const invoke = bridge.invoke,
    sent = [];
  bridge.invoke = (cmd, args) => {
    if (cmd === "run" && args.request.action === "execute")
      sent.push(args.request.query);
    return invoke(cmd, args);
  };
  const editor = await openMySQL(page);
  const bad = sales("refunded").replace("total_krw", "totall_krw");
  await execute(page, bad);
  await expect(space(page).getByRole("alert")).toContainText("totall_krw");
  await execute(page, "SELECT COUNT(*) AS n FROM orders;");
  await expect(space(page).locator(".result-count")).toHaveText("1행");
  await button(page, "실행 기록").click();
  const search = page.getByLabel("쿼리 검색", { exact: true });
  await search.fill("실패 totall_krw");
  await expect(page.locator(".snippet")).toHaveCount(1);
  await search.press("Enter");
  await expect(space(page).locator(".prior-issue")).toContainText("totall_krw");
  expect(sent).toHaveLength(2);
  await button(space(page), "쿼리 수정").click();
  await expect
    .poll(() => page.evaluate(() => getSelection().toString()))
    .toBe("totall_krw");
  await page.keyboard.insertText("total_krw");
  await expect(space(page).locator(".prior-issue")).toHaveCount(0);
  await editor.press("ControlOrMeta+Enter");
  await expect(space(page).locator(".result-count")).toHaveText("3행");
  expect(sent.at(-1)).toBe(sales("refunded"));
  await page.reload();
  await button(page, "실행 기록").click();
  await expect(page.locator(".snippet")).toHaveCount(0);
  expect(sent).toHaveLength(3);
});

test("실행 확인을 닫으면 기록이 생기지 않고 응답 대기 취소는 실패와 구분된다", async ({
  page,
}) => {
  await openMySQL(page);
  await execute(page, "UPDATE orders SET status = status WHERE 1 = 0;");
  await expect(page.getByRole("dialog")).toBeVisible();
  await page.keyboard.press("Escape");
  await button(page, "실행 기록").click();
  await expect(page.locator(".snippet")).toHaveCount(0);
  await execute(page, "SELECT SLEEP(2) AS delay_test;");
  await button(space(page), "대기 취소").click();
  await expect(page.locator(".snippet .run-issue")).toHaveText("대기 취소");
  await page.locator(".snippet-open").click();
  await expect(space(page).locator(".prior-issue")).toContainText(
    "서버에서 결과를 확인하세요",
  );
  await expect(page.locator(".snippet")).toHaveCount(1);
});

async function saveQuery(page, name, copy = false) {
  await activeEditor(page).press(
    copy ? "ControlOrMeta+Shift+s" : "ControlOrMeta+s",
  );
  const modal = page.getByRole("dialog");
  await modal.getByLabel("쿼리 이름").fill(name);
  await button(modal, copy ? "사본 저장" : "저장").click();
  await expect(page.locator(".tab.active")).toContainText(name);
}
test("원본과 사본을 분리하고 취소·갱신·재시작해도 각 내용과 행 제한이 유지된다", async ({
  page,
  bridge,
}) => {
  const invoke = bridge.invoke,
    sent = [];
  bridge.invoke = (cmd, args) => {
    if (cmd === "run" && args.request.action === "execute")
      sent.push(args.request);
    return invoke(cmd, args);
  };
  const editor = await openMySQL(page);
  await replace(page, sales("paid"));
  await saveQuery(page, "채널별 결제액");
  await replace(page, sales("refunded"));
  const limit = space(page).getByLabel("최대 행 수");
  await limit.selectOption("25");
  await editor.press("ControlOrMeta+s");
  const modal = page.getByRole("dialog"),
    name = modal.getByLabel("쿼리 이름");
  await button(modal, "사본 만들기").click();
  await expect(name).toHaveValue("채널별 결제액 복사본");
  await name.fill("채널별 결제액");
  await expect(button(modal, "사본 저장")).toBeDisabled();
  await name.press("Escape");
  await expect(page.locator(".snippet")).toHaveCount(1);
  await expect(editor).toContainText("refunded");
  await saveQuery(page, "채널별 환불액", true);
  await expect(page.locator(".snippet")).toHaveCount(2);
  await replace(page, sales("refunded") + "\n-- refund");
  await editor.press("ControlOrMeta+s");
  await button(modal, "저장").click();
  await expect(page.locator(".snippet")).toHaveCount(2);
  await page.reload();
  await button(page, "저장한 쿼리").click();
  const open = (name) =>
    page.locator(".snippet-open", { hasText: name }).click();
  await open("채널별 결제액");
  await expect(editor).toContainText("'paid'");
  await expect(limit).toHaveValue("100");
  await open("채널별 환불액");
  await expect(editor).toContainText("-- refund");
  await expect(limit).toHaveValue("25");
  expect(sent).toEqual([]);
});

async function quick(page, term) {
  await page.keyboard.press("ControlOrMeta+p");
  const input = page.getByRole("combobox", { name: "탭, 쿼리 및 작업 찾기" });
  await input.fill(term);
  return input;
}
test("빠른 전환 · 검색된 본문과 열리는 미저장 콘솔 및 원래 저장본이 일치한다", async ({
  page,
  bridge,
}) => {
  const run = bridge.invoke,
    sent = [];
  bridge.invoke = (cmd, args) => {
    if (cmd === "run" && args.request.action === "execute")
      sent.push(args.request.query);
    return run(cmd, args);
  };
  await page.setViewportSize({ width: 1024, height: 680 });
  const editor = await openMySQL(page);
  await replace(page, sales("paid"));
  await saveQuery(page, "채널별 결제액");
  await replace(page, sales("shipped"));
  await page.keyboard.press("ControlOrMeta+t");
  await expect(page.locator(".tab.active")).toContainText("콘솔 2");
  await replace(page, "SELECT '문서대조-912' AS note;");
  const input = await quick(page, "채널별 paid");
  const match = page.getByRole("option", { name: /채널별 결제액/ });
  await expect(match).toHaveCount(1);
  await expect(match).toContainText("저장본");
  await expect(match.locator("code mark")).toHaveText("paid");
  await input.press("Enter");
  await expect(page.locator(".tab.active")).toContainText("사본");
  await expect(editor).toContainText("'paid'");
  await quick(page, "mysql shipped");
  await expect(match).toContainText("미저장");
  await expect(match.locator("code mark")).toHaveText("shipped");
  await input.press("Enter");
  await expect(editor).toContainText("'shipped'");
  await quick(page, "문서대조-912");
  await input.press("Enter");
  await expect(editor).toContainText("문서대조-912");
  await editor.press("ControlOrMeta+w");
  await button(page.getByRole("dialog"), "저장하지 않고 닫기").click();
  await quick(page, "문서대조-912");
  await expect(page.getByRole("dialog").getByRole("option")).toHaveCount(0);
  expect(sent).toHaveLength(0);
});

test("다른 연결 · 초안과 제한을 별도 콘솔로 옮기고 명시한 대상에서만 실행한다", async ({
  page,
  bridge,
}) => {
  const invoke = bridge.invoke,
    sent = [];
  bridge.invoke = (cmd, args) => {
    if (cmd === "run" && args.request.action === "execute")
      sent.push([
        args.id,
        args.request.database,
        args.request.limit,
        args.request.query,
      ]);
    return invoke(cmd, args);
  };
  await page.setViewportSize({ width: 1024, height: 680 });
  const editor = await openMySQL(page),
    limit = space(page).getByLabel("최대 행 수");
  await limit.selectOption("25");
  await execute(page, sales("paid"));
  await expect(
    space(page).getByRole("gridcell", { name: "2777900" }),
  ).toBeVisible();
  await saveQuery(page, "채널별 결제액");
  await replace(page, sales("refunded"));
  await button(space(page), "다른 연결에서 열기").click();
  const target = page.getByLabel("대상 연결과 DB 검색");
  await expect(target).toBeFocused();
  await expect(page.getByRole("option", { name: /Redis|MongoDB/ })).toHaveCount(
    0,
  );
  await expect(page.getByRole("dialog")).toContainText("최대 25행");
  await target.fill("maria quarry");
  await expect(page.getByRole("dialog").getByRole("option")).toHaveCount(1);
  await target.press("Enter");
  await expect(editor).toBeFocused();
  await expect(space(page).locator(".crumb")).toHaveText("Local MariaDB");
  await expect(editor).toContainText("refunded");
  await expect(limit).toHaveValue("25");
  await expect(space(page).getByRole("gridcell")).toHaveCount(0);
  expect(sent).toEqual([["demo-13306", "quarry_demo", 25, sales("paid")]]);
  await editor.press("ControlOrMeta+Enter");
  await expect(
    space(page).getByRole("gridcell", { name: "1150800" }),
  ).toBeVisible();
  expect(sent[1]).toEqual(["demo-13307", "quarry_demo", 25, sales("refunded")]);
  await editor.press("ControlOrMeta+s");
  await expect(button(page.getByRole("dialog"), "사본 만들기")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.keyboard.press("ControlOrMeta+2");
  await expect(space(page).locator(".crumb")).toHaveText("Local MySQL");
  await expect(editor).toContainText("refunded");
  await expect(limit).toHaveValue("25");
  await expect(
    space(page).getByRole("gridcell", { name: "2777900" }),
  ).toBeVisible();
  expect(sent).toHaveLength(2);
});

test("복제 범위 · 빠른 전환에서 선택한 문장만 가져오거나 전체 쿼리로 바꾼다", async ({
  page,
  bridge,
}) => {
  const original = bridge.invoke,
    sent = [];
  bridge.invoke = (cmd, args) => {
    if (cmd === "run" && args.request.action === "execute")
      sent.push(args.request);
    return original(cmd, args);
  };
  await page.setViewportSize({ width: 1024, height: 680 });
  const editor = await openMySQL(page),
    modal = page.getByRole("dialog");
  await replace(page, sales("paid") + "\n\n" + sales("refunded"));
  await button(space(page), "현재 문장 선택").click();
  await (await quick(page, "다른 연결")).press("Enter");
  const field = modal.getByRole("combobox", { name: "대상 연결과 DB 검색" });
  await expect(field).toBeFocused();
  await expect(button(modal, "선택 5줄")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await field.fill("maria");
  await field.press("Enter");
  await expect(space(page).locator(".crumb")).toHaveText("Local MariaDB");
  await expect(editor).toContainText("refunded");
  await expect(editor).not.toContainText("paid");
  await page.keyboard.press("ControlOrMeta+2");
  await button(space(page), "다른 연결에서 열기").click();
  await button(modal, "전체 쿼리").click();
  await expect(field).toBeFocused();
  await field.fill("13307");
  await field.press("Enter");
  await expect(space(page).locator(".worktop strong")).toHaveText(
    "콘솔 1 · 사본",
  );
  await expect(editor).toContainText("paid");
  await expect(editor).toContainText("refunded");
  expect(sent).toEqual([]);
});

test("현재 문장 실행 · 앞뒤 SQL과 따옴표, 빈 줄, 확인이 필요한 문장을 구분한다", async ({
  page,
  bridge,
}) => {
  const invoke = bridge.invoke,
    sent = [];
  bridge.invoke = (cmd, args) => {
    if (cmd === "run" && args.request.action === "execute")
      sent.push(args.request.query);
    return invoke(cmd, args);
  };
  await page.setViewportSize({ width: 1024, height: 680 });
  const editor = await openMySQL(page);
  const a = "SELECT 'a;b' AS label;",
    c = "UPDATE orders SET status = status WHERE 1 = 0;";
  await replace(page, a + " -- 결제\n\n" + sales("refunded") + "\n" + c);
  const line = (i) => editor.locator(".cm-line").nth(i);
  await line(0).click();
  await editor.press("Alt+Enter");
  const work = space(page);
  await expect(work.getByRole("gridcell", { name: "a;b" })).toBeVisible();
  await expect(button(work, "1줄 실행됨")).toBeVisible();
  expect(sent).toEqual([a]);
  await line(1).click();
  await editor.press("Alt+Enter");
  await expect(page.getByText(/SQL 문장을 찾지 못했습니다/)).toBeVisible();
  await line(4).click();
  await button(work, "현재 문장 실행").click();
  await expect(work.getByRole("gridcell", { name: "1150800" })).toBeVisible();
  await expect(editor).toBeFocused();
  await expect(button(work, "3–7줄 실행됨")).toBeVisible();
  expect(sent).toEqual([a, sales("refunded")]);
  await line(7).click();
  await editor.press("Alt+Enter");
  const confirm = page.getByRole("dialog");
  await expect(confirm).toContainText(c);
  await expect(confirm).not.toContainText("refunded");
  await button(confirm, "취소").click();
  await expect(work.getByRole("gridcell", { name: "1150800" })).toBeVisible();
  expect(sent).toEqual([a, sales("refunded"), c]);
});

test("실행 위치 · 같은 문장이 반복돼도 실제 실행한 위치로 돌아가며 변경한 문장에는 점프하지 않는다", async ({
  page,
  bridge,
}) => {
  const invoke = bridge.invoke,
    sent = [];
  bridge.invoke = (cmd, args) => {
    if (cmd === "run" && args.request.action === "execute")
      sent.push(args.request.query);
    return invoke(cmd, args);
  };
  const editor = await openMySQL(page),
    work = space(page);
  const q = sales("delivered");
  await replace(page, [q, sales("paid"), sales("refunded"), q].join("\n\n"));
  await editor.press("Alt+Enter");
  await expect(button(work, "19–23줄 실행됨")).toBeVisible();
  await editor.press("ControlOrMeta+Home");
  await page.keyboard.insertText("-- 오전 마감\n");
  await expect(button(work, "20–24줄 실행됨")).toBeVisible();
  await button(work, "결과 확대").click();
  await button(work, "20–24줄 실행됨").click();
  await expect(editor).toBeFocused();
  await expect(editor.locator(".cm-line").nth(19)).toBeInViewport();
  await expect
    .poll(() => page.evaluate(() => getSelection().toString()))
    .toBe(q);
  await page.keyboard.insertText(sales("shipped"));
  await expect(work.getByTitle("편집기에서 실행문 선택")).toHaveCount(0);
  await expect(editor.locator(".cm-line").nth(3)).toContainText("delivered");
  await expect(editor.locator(".cm-line").nth(21)).toContainText("shipped");
  await button(work, "실행문 보기").click();
  await expect(page.getByRole("dialog")).toContainText("delivered");
  await expect(page.getByRole("dialog")).not.toContainText("shipped");
  expect(sent).toEqual([q]);
});

test("저장한 쿼리 · 최대 행 수만 바뀌어도 저장과 취소를 구분하고 재실행 없이 복구한다", async ({
  page,
}) => {
  const editor = await openMySQL(page);
  await replace(page, sales("paid"));
  await saveQuery(page, "월간 집계");
  const limit = space(page).getByLabel("최대 행 수"),
    modal = page.getByRole("dialog"),
    dirty = page.locator(".titlebar .dot");
  await limit.selectOption("25");
  await expect(dirty).toHaveCount(1);
  await editor.press("ControlOrMeta+w");
  await expect(modal).toContainText("저장하지 않은 변경");
  await button(modal, "취소").click();
  await limit.selectOption("100");
  await expect(dirty).toHaveCount(0);
  await limit.selectOption("25");
  await replace(page, sales("shipped"));
  await replace(page, sales("paid"));
  await expect(dirty).toHaveCount(1);
  await editor.press("ControlOrMeta+s");
  await expect(modal).toContainText("최대 100 → 25행");
  await button(modal, "저장").click();
  await expect(dirty).toHaveCount(0);
  await editor.press("ControlOrMeta+w");
  await page.locator(".snippet-open", { hasText: "월간 집계" }).click();
  await expect(limit).toHaveValue("25");
  await expect(editor).toContainText("paid");
  await expect(space(page).getByRole("gridcell")).toHaveCount(0);
});

test("검색 결과 삭제 · 숨겨진 저장본은 남고 되돌리면 원래 편집 탭과 연결된다", async ({
  page,
}) => {
  const editor = await openMySQL(page);
  await replace(page, sales("paid"));
  await saveQuery(page, "배송팀 · 결제");
  await editor.press("ControlOrMeta+t");
  await expect(space(page).locator(".worktop strong")).toHaveText("콘솔 2");
  await replace(page, sales("refunded"));
  await saveQuery(page, "회계팀 · 환불");
  await replace(page, sales("shipped"));
  const input = page.getByLabel("쿼리 검색", { exact: true }),
    entries = page.locator(".snippet"),
    modal = page.getByRole("dialog");
  await input.fill("해외");
  await expect(button(page, "검색 결과 삭제")).toBeDisabled();
  await input.fill("회계팀");
  await button(page, "검색 결과 삭제").click();
  await expect(modal).toContainText("회계팀 · 환불");
  await button(modal, "1개 삭제").click();
  await expect(input).toBeFocused();
  await input.fill("");
  await expect(entries).toHaveCount(1);
  await expect(entries).toContainText("배송팀");
  await button(page, "되돌리기").click();
  await expect(entries).toHaveCount(2);
  await entries.first().locator(".snippet-open").click();
  await expect(page.locator(".tab")).toHaveCount(3);
  await expect(editor).toContainText("shipped");
  await editor.press("ControlOrMeta+s");
  await expect(button(modal, "원본 수정")).toBeVisible();
  await button(modal, "취소").click();
  await input.fill("회계팀");
  await button(page, "검색 결과 삭제").click();
  await button(modal, "1개 삭제").click();
  await page.reload();
  await button(page, "저장한 쿼리").click();
  await expect(entries).toHaveCount(1);
  await expect(entries).toContainText("배송팀");
});
test("기록 정리 · 확인창을 연 후 완료된 쿼리가 있어도 원래 선택 범위만 삭제한다", async ({
  page,
  bridge,
}) => {
  const invoke = bridge.invoke;
  let release;
  const held = new Promise((done) => {
    release = done;
  });
  let started = false;
  bridge.invoke = async (cmd, args) => {
    if (
      cmd === "run" &&
      args.request.action === "execute" &&
      args.request.query.includes("later")
    ) {
      started = true;
      await held;
    }
    return invoke(cmd, args);
  };
  await openMySQL(page);
  const entries = page.locator(".snippet");
  await execute(page, "SELECT 'paid' AS current_status");
  await expect(
    space(page).getByRole("gridcell", { name: "paid" }),
  ).toBeVisible();
  await execute(page, "SELECT 'paid later' AS current_status");
  await expect.poll(() => started).toBe(true);
  await button(page, "실행 기록").click();
  await page.getByLabel("쿼리 검색", { exact: true }).fill("paid");
  await button(page, "검색 결과 삭제").click();
  const modal = page.getByRole("dialog");
  await expect(modal).toContainText("검색 결과 1개만");
  release();
  await expect(entries).toHaveCount(2);
  await button(modal, "1개 삭제").click();
  await expect(entries).toHaveCount(1);
  await expect(entries).toContainText("later");
  await button(page, "되돌리기").click();
  await expect(entries).toHaveCount(2);
  await expect(entries.first()).toContainText("later");
});

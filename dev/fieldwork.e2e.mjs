import { test, expect } from "./ui-fixture.mjs";
const button = (where, name) =>
  where.getByRole("button", { name, exact: typeof name === "string" });
const cell = (where, name) =>
  where.getByRole("gridcell", { name, exact: true }).first();
const active = (page) => page.locator(".workspace:not([hidden])");
async function open(page, bridge, db = "MySQL", table = "orders") {
  await bridge.invoke("add_demos");
  await page.goto("/");
  const src = page
    .locator(".source")
    .filter({ has: button(page, "Local " + db) });
  await button(src, "Local " + db).click();
  await src.getByTitle(table, { exact: true }).click();
  const w = active(page);
  await expect(w.getByRole("gridcell").first()).toBeVisible();
  return w;
}
test.use({ viewport: { width: 1152, height: 720 } });
test("주문 확인 중 새로고침과 구조 왕복 후 마지막 행, 상세 검색, 수동 너비 유지", async ({
  page,
  bridge,
}) => {
  const w = await open(page, bridge);
  const grid = w.getByRole("grid");
  const header = w.getByRole("columnheader", { name: "order_no" });
  const resize = header.locator(".resize-col");
  const pos = await resize.boundingBox();
  await page.mouse.move(pos.x + pos.width / 2, pos.y + 10);
  await page.mouse.down();
  await page.mouse.move(pos.x + 87, pos.y + 10);
  await page.mouse.up();
  const width = (await header.boundingBox()).width;
  expect(width).toBeGreaterThan(150);
  for (const n of [101, 201]) {
    await button(w, "다음 페이지").click();
    await expect(cell(w, "Q-" + (10000 + n))).toBeVisible();
    expect((await header.boundingBox()).width).toBe(width);
  }
  await cell(w, "Q-10201").click();
  await grid.press("ControlOrMeta+End");
  const selected = cell(w, "Q-10256");
  await selected.dblclick();
  const search = w.getByPlaceholder("필드명 또는 값 찾기");
  await search.fill("order_no");
  await selected.click();
  const before = await grid.evaluate((el) => el.scrollTop);
  for (const action of ["refresh", "schema"]) {
    if (action === "refresh") await grid.press("ControlOrMeta+r");
    else {
      await button(w, "구조").click();
      await expect(
        w.getByRole("columnheader", { name: "열 이름" }),
      ).toBeVisible();
      await button(w, "데이터").click();
    }
    await expect(w.locator(".current-cell")).toHaveText("Q-10256");
    await expect(search).toHaveValue("order_no");
    await expect(selected).toBeInViewport({ ratio: 0.95 });
    expect((await header.boundingBox()).width).toBe(width);
    expect(await grid.evaluate((el) => el.scrollTop)).toBe(before);
  }
  await button(w, "이전 페이지").click();
  await expect(cell(w, "Q-10101")).toBeVisible();
  await expect(w.locator(".current-cell")).toHaveCount(0);
  await expect(search).toHaveCount(0);
});

test("환불액에서 집계에 포함된 9건만 저장하고 재조회 없이 원래 94행으로 이동", async ({
  page,
  bridge,
}) => {
  const w = await open(page, bridge);
  await button(w, "차트").click();
  await w
    .getByLabel("집계", { exact: true })
    .selectOption({ label: "total_krw 합계" });
  let requests = 0;
  const actual = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (cmd === "run" && args.request.action === "browse") requests++;
    return actual(cmd, args);
  };
  const bar = w.getByRole("button", { name: /refunded.*907,800.*9행/ });
  await bar.press("Enter");
  const details = page.getByRole("dialog", { name: "그룹 원본" });
  await expect(details.locator(".group-summary")).toContainText("907,800");
  await expect(details.getByRole("gridcell", { name: "refunded" })).toHaveCount(
    9,
  );
  await button(details, "내보내기").click();
  const save = page.getByRole("dialog", { name: "결과 내보내기" });
  await expect(save.locator("option:checked")).toHaveText(
    "그룹 원본 · refunded · 9행",
  );
  await button(save, "JSON 저장").click();
  await expect(save).toBeHidden();
  const rows = JSON.parse(bridge.exports[0].data);
  expect(rows).toHaveLength(9);
  expect(rows.every((r) => r.status === "refunded")).toBe(true);
  expect(rows.reduce((s, r) => s + r.total_krw, 0)).toBe(907800);
  await cell(details, "Q-10094").click();
  await button(details, "표에서 보기").click();
  await expect(details).toBeHidden();
  await expect(w.locator(".current-cell")).toHaveText("Q-10094");
  await expect(w.locator(".current-cell")).toBeInViewport();
  await expect(w.locator(".inspector")).toContainText("행 상세 · 94");
  await button(w, "차트").click();
  await bar.click();
  await page.keyboard.press("Escape");
  await expect(details).toBeHidden();
  await expect(bar).toBeVisible();
  expect(requests).toBe(0);
});

test("MongoDB JSON에서 중첩 필드를 찾고 해당 문서만 복사, 페이지와 표까지 이어서 확인", async ({
  page,
  bridge,
  readClipboard,
}) => {
  const w = await open(page, bridge, "MongoDB");
  const json = w.locator(".jsonview"),
    entry = json.locator('[aria-current="true"]');
  await cell(w, "Q-10012").click();
  await button(w, "JSON").click();
  const before = await json.locator("pre").textContent();
  await page.keyboard.press("ControlOrMeta+f");
  const input = w.getByRole("search").getByRole("textbox");
  const term = '"sku": "KR-0006"';
  await input.fill(term);
  await expect(w.getByRole("status")).toContainText("1 / 18");
  await input.press("Shift+Enter");
  await expect(w.getByRole("status")).toContainText("18 / 18");
  await expect(entry.locator("mark").first()).toBeInViewport();
  expect((await entry.locator("mark").allTextContents()).join("")).toBe(term);
  await expect(json.locator("pre")).toHaveText(before);
  await button(json, "92행 복사").click();
  await expect
    .poll(readClipboard)
    .toBe(JSON.stringify(JSON.parse(before)[91], null, 2));
  await button(json, "현재 페이지 복사").click();
  await expect.poll(readClipboard).toBe(before);
  await input.press("Escape");
  await button(w, "데이터").click();
  await expect(w.locator(".current-cell")).toHaveText("Q-10092");
  await expect(w.locator(".current-cell")).toBeInViewport();
  await button(w, "JSON").click();
  await button(w, /현재 페이지에서 찾기/).click();
  await input.fill("q-10156");
  await expect(w.getByRole("status")).toContainText("일치 없음");
  await button(w, "다음 페이지").click();
  await expect(w.getByRole("status")).toContainText("1 / 1");
  await expect(entry.locator("mark")).toHaveText("Q-10156");
  await expect(entry.locator("mark")).toBeInViewport();
  await button(w, "대소문자 구분").click();
  await expect(w.getByRole("status")).toContainText("일치 없음");
  await expect(entry.locator("mark")).toHaveCount(0);
  await input.press("Escape");
  await button(json, "156행 복사").click();
  expect(JSON.parse(await readClipboard()).orderNo).toBe("Q-10156");
});

test("최근 필터에서 성공한 조건만 선택하며 원래의 마지막 페이지와 셀로 돌아온다", async ({
  page,
  bridge,
}) => {
  const w = await open(page, bridge, "MariaDB");
  const history = button(w, "최근 필터");
  const input = w.getByLabel("필터 조건");
  const apply = async (value) => {
    await input.fill(value);
    await input.press("Shift+Enter");
  };
  for (const order of ["Q-10101", "Q-10201"]) {
    await button(w, "다음 페이지").click();
    await expect(cell(w, order)).toBeVisible();
  }
  await cell(w, "Q-10201").click();
  await page.keyboard.press("ControlOrMeta+End");
  await cell(w, "Q-10256").click();
  await apply("id = 12");
  await expect(cell(w, "Q-10012")).toBeVisible();
  await apply("misspelled_name = 1");
  await expect(w.getByRole("alert")).toBeVisible();
  await button(w, "이전 조건 복원").click();
  await history.click();
  const menu = w.getByRole("menu", { name: "최근 필터" });
  await expect(menu.getByRole("menuitem")).toHaveCount(1);
  await expect(menu).toContainText("201행부터");
  await page.keyboard.press("Enter");
  await expect(w.locator(".current-cell")).toHaveText("Q-10256");
  await expect(w.locator(".current-cell")).toBeInViewport({ ratio: 0.97 });
  await expect(w.locator(".result-foot")).toContainText("201 – 256");
  await input.fill("id = 42");
  await expect(history).toBeDisabled();
  await page.keyboard.press("Escape");
  await history.click();
  await expect(menu.getByRole("menuitem")).toHaveText("id = 12");
  await page.keyboard.press("Escape");
  await expect(menu).toBeHidden();
  await expect(history).toBeFocused();
});

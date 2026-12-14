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

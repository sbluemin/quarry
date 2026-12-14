import { test, expect } from "./ui-fixture.mjs";

test.use({ viewport: { width: 1024, height: 680 } });
async function orders(page, bridge, db) {
  const profiles = await bridge.invoke("add_demos");
  const { name, id } = profiles.find((p) => p.engine === db);
  const reads = [];
  const invoke = bridge.invoke;
  bridge.invoke = (cmd, args) => {
    if (cmd === "run" && args.request.action === "browse")
      reads.push({ id: args.id, ...args.request });
    return invoke(cmd, args);
  };
  await page.goto("/");
  const tree = page.locator(".source-tree");
  await tree.getByRole("button", { name, exact: true }).click();
  const original = tree.getByTitle("orders", { exact: true });
  await original.click();
  const w = page.locator(".workspace:not([hidden])");
  const cell = (name) => w.getByRole("gridcell", { name, exact: true }).first();
  const input = w.getByLabel("필터 조건");
  const tabs = page.locator(".tabstrip .tab");
  async function type(text) {
    await input.press("ControlOrMeta+a");
    await page.keyboard.insertText(text);
  }
  await expect(cell("Q-10001")).toBeVisible();
  return { reads, id, w, cell, input, tabs, type, original };
}

test("조건 비교 · 원본의 페이지와 선택 유지, 새 탭의 독립적인 필터와 정렬, 닫힌 탭 복원", async ({
  page,
  bridge,
}) => {
  const { reads, id, w, input, tabs, type, original } = await orders(
    page,
    bridge,
    "sqlserver",
  );
  const count = w.locator(".result-count");
  await w.getByRole("combobox", { name: "페이지 행 수" }).selectOption("25");
  await expect(count).toHaveText("25행");
  await w
    .getByRole("columnheader", { name: "order_no" })
    .getByRole("button")
    .click();
  await expect(
    w.getByRole("columnheader", { name: "order_no" }),
  ).toHaveAttribute("aria-sort", "ascending");
  await type("status = 'paid'");
  await input.press("ControlOrMeta+Enter");
  await expect(w.locator(".applied-label")).toBeVisible();
  await w.getByRole("button", { name: "다음 페이지" }).click();
  const chosen = w.locator("[data-grid-row='2'][data-grid-col='1']");
  await chosen.click();
  const value = await chosen.textContent();
  await type("status = 'refunded'");
  const before = reads.length;
  await input.press("Alt+Enter");
  await expect(tabs).toHaveCount(2);
  await expect(count).toHaveText("23행");
  expect(reads.slice(before)).toEqual([
    expect.objectContaining({
      id,
      database: "quarry_demo",
      object: "orders",
      action: "browse",
      filter: "status = 'refunded'",
      sort: "order_no",
      limit: 25,
      offset: 0,
    }),
  ]);
  await expect(tabs.locator(".tab-context")).toHaveText([
    "status=paid",
    "status=refunded",
  ]);
  await type("status = 'shipped'");
  await input.press("ControlOrMeta+Enter");
  await expect(tabs.last().locator(".tab-context")).toHaveText(
    "status=shipped",
  );
  const after = reads.length;
  await original.click();
  await expect(input).toHaveText("status = 'paid'");
  await expect(w.locator(".current-cell")).toHaveText(value);
  await expect(
    w.getByRole("rowheader", { name: "28", exact: true }),
  ).toBeVisible();
  expect(reads).toHaveLength(after);
  await page.keyboard.press("ControlOrMeta+p");
  const dlg = page.getByRole("dialog");
  await dlg.getByRole("combobox").fill("orders shipped");
  await expect(dlg.getByRole("option")).toHaveCount(1);
  await dlg.getByRole("option").click();
  await expect(input).toHaveText("status = 'shipped'");
  await type("do_not_replay_this_draft");
  await page.keyboard.press("ControlOrMeta+w");
  await expect(tabs).toHaveCount(1);
  await page.keyboard.press("ControlOrMeta+Shift+t");
  await expect(tabs).toHaveCount(2);
  await expect(input).toHaveText("status = 'shipped'");
  await expect(w.locator(".applied-label")).toBeVisible();
  expect(reads.at(-1).filter).toBe("status = 'shipped'");
  expect(reads).toHaveLength(after + 1);
});

test("MongoDB 비교 · 탭 메뉴와 필터 버튼으로 독립된 조회, 오류를 원본에서 격리", async ({
  page,
  bridge,
}) => {
  const { reads, tabs, w, input, type } = await orders(page, bridge, "mongodb");
  const seoul = '{"customer.city":"서울"}';
  await type(seoul);
  await input.press("ControlOrMeta+Enter");
  await expect(w.locator(".result-count")).toHaveText("34행");
  await tabs.first().click({ button: "right" });
  await page
    .getByRole("menuitem", { name: "같은 조건으로 새 탭 열기" })
    .click();
  await expect(tabs).toHaveCount(2);
  await expect(w.locator(".result-count")).toHaveText("34행");
  const labels = tabs.locator(".tab-context");
  await expect(labels).toHaveText([
    "1 · customer.city=서울",
    "2 · customer.city=서울",
  ]);
  const invalid = '{"customer.city":}';
  await type(invalid);
  await w.getByRole("button", { name: "새 탭에서 조회" }).click();
  await expect(tabs).toHaveCount(3);
  await expect(input).toHaveText(invalid);
  await expect(w.locator(".error").first()).toBeVisible();
  const requests = reads.length;
  await page.keyboard.press("ControlOrMeta+2");
  await expect(w.locator(".result-count")).toHaveText("34행");
  await expect(input).toHaveText(seoul);
  await expect(w.locator(".error")).toHaveCount(0);
  expect(reads).toHaveLength(requests);
});

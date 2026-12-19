import { test, expect } from "./ui-fixture.mjs";

const button = (root, name) => root.getByRole("button", { name, exact: true });
const cell = (root, name) =>
  root.getByRole("gridcell", { name, exact: true }).first();

async function ready(page, bridge) {
  await page.addInitScript(() =>
    Object.defineProperty(navigator, "clipboard", {
      value: {
        writeText: async (text) => {
          window.copied = text;
        },
      },
    }),
  );
  const seen = [];
  const invoke = bridge.invoke;
  await bridge.invoke("add_demos");
  bridge.invoke = async (command, args) => {
    if (command === "run") seen.push(args);
    return invoke(command, args);
  };
  await page.goto("/");
  const w = page.locator(".workspace:not([hidden])");
  const grid = w.getByRole("grid");
  const dialog = page.getByRole("dialog", { name: "행 비교" });
  async function open(name, table = "orders") {
    const source = page.locator(".source").filter({ has: button(page, name) });
    await button(source, name).click();
    await source.getByTitle(table, { exact: true }).click();
    await expect(grid.getByRole("gridcell").first()).toBeVisible();
  }
  async function choose(action) {
    await page.keyboard.press("Shift+F10");
    await w.getByRole("menuitem", { name: action, exact: true }).click();
  }
  return { seen, w, grid, dialog, open, choose };
}

test("행 비교 · 다른 DB의 같은 행, 새로고침과 기준 탭 닫기", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const { seen, w, grid, dialog, open, choose } = await ready(page, bridge);
  await open("Local MySQL");
  await cell(grid, "Q-10012").dblclick();
  const n = seen.length;
  await button(w.locator(".inspector"), "비교 기준으로 지정").click();
  const pinned = button(page, "비교 기준 해제");
  await expect(pinned).toContainText("Local MySQL");
  expect(seen).toHaveLength(n);
  await open("Local PostgreSQL", "public.orders");
  await cell(grid, "Q-10012").click();
  const m = seen.length;
  await choose("기준 행과 비교");
  await expect(dialog).toContainText("모든 필드가 같습니다");
  await expect(dialog.locator("thead")).toContainText("Local MySQL");
  await expect(dialog.locator("thead")).toContainText("Local PostgreSQL");
  await expect(dialog.locator("tbody tr")).toHaveCount(9);
  await page.keyboard.press("Escape");
  await expect(grid).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(grid.locator(".current-cell")).toHaveText("Q-10013");
  await choose("기준 행과 비교");
  const row = dialog.getByRole("row").filter({ hasText: "order_no" });
  await expect(row.locator("td")).toHaveText(["Q-10012", "Q-10013"]);
  expect(seen).toHaveLength(m);
  await button(dialog, "현재 행을 기준으로").click();
  await expect(pinned).toContainText("Local PostgreSQL");
  await expect(grid).toBeFocused();
  await page.keyboard.press("ControlOrMeta+r");
  await expect.poll(() => seen.length).toBeGreaterThan(m);
  await expect(grid.locator(".current-cell")).toHaveText("Q-10013");
  await expect(pinned).toContainText("Local PostgreSQL");
  await page.keyboard.press("ControlOrMeta+w");
  await expect(pinned).toHaveCount(0);
  await expect(grid.locator(".current-cell")).toHaveText("Q-10012");
});

test("행 비교 · 재실행 전의 값을 고정하고 숫자와 공백을 그대로 복사한다", async ({
  page,
  bridge,
}) => {
  const { w, grid, dialog, open, choose } = await ready(page, bridge);
  await open("Local MySQL");
  await button(w, "콘솔 열기").click();
  const editor = w.getByLabel("쿼리 편집기");
  async function query(fields, amount) {
    await editor.press("ControlOrMeta+a");
    await page.keyboard.insertText(
      "SELECT order_no, " +
        fields +
        ", " +
        amount +
        " AS balance FROM orders WHERE id = 12",
    );
    await editor.press("ControlOrMeta+Enter");
    await expect(cell(grid, amount)).toBeVisible();
    await cell(grid, "Q-10012").click();
  }
  await query(
    "NULL AS note,'a ' AS flag,'12' AS marker",
    "9007199254740992.4300",
  );
  await choose("비교 기준으로 지정");
  await query(
    "'NULL' AS note,'a' AS flag,12 AS marker",
    "9007199254740992.4301",
  );
  await choose("기준 행과 비교");
  await expect(dialog.locator("thead")).toContainText("Q-10012");
  await expect(dialog.locator("tbody td")).toHaveText([
    "NULL",
    '"NULL"',
    '"a "',
    "a",
    '"12"',
    "12",
    "9007199254740992.4300",
    "9007199254740992.4301",
  ]);
  await expect(dialog.locator("tbody mark")).toHaveText(["0", "1"]);
  for (const [label, expected] of [
    ["기준 flag", "a "],
    ["기준 balance", "9007199254740992.4300"],
    ["현재 note", "NULL"],
  ]) {
    await button(dialog, label + " 복사").click();
    await expect.poll(() => page.evaluate(() => window.copied)).toBe(expected);
  }
  await page.keyboard.press("Escape");
  await button(page, "비교 기준 해제").click();
  await expect(grid).toBeFocused();
});

test("행 비교 · MongoDB에서 선택한 경로만 JSON으로 복사하고 검색으로 가린 값은 제외한다", async ({
  page,
  bridge,
}) => {
  const { seen, w, grid, dialog, open, choose } = await ready(page, bridge);
  await open("Local MongoDB");
  await button(w, "콘솔 열기").click();
  const editor = w.getByLabel("쿼리 편집기");
  async function project(original) {
    const stage = original ? "old" : "new";
    const command = {
      aggregate: "orders",
      pipeline: [
        { $match: { orderNo: "Q-10012" } },
        {
          $project: {
            _id: 0,
            orderNo: 1,
            items: { $literal: [{ quantity: original ? 2 : 5 }] },
            contact: { $literal: stage + "@example.com" },
            payment: { $literal: { tax: original ? 1080 : 2090 } },
            stage: { $literal: stage },
          },
        },
      ],
    };
    await editor.press("ControlOrMeta+a");
    await page.keyboard.insertText(JSON.stringify(command));
    await editor.press("ControlOrMeta+Enter");
    await expect(cell(grid, stage)).toBeVisible();
    await cell(grid, "Q-10012").click();
  }
  await project(true);
  await choose("비교 기준으로 지정");
  await project(false);
  await choose("기준 행과 비교");
  const n = seen.length;
  const clipboard = () => page.evaluate(() => JSON.parse(window.copied));
  const values = [
    { field: "items[0].quantity", baseline: 2, current: 5 },
    { field: "payment.tax", baseline: 1080, current: 2090 },
  ];
  for (const { field } of values)
    await dialog.getByRole("checkbox", { name: field + " 선택" }).check();
  await button(dialog, "선택 2개 JSON 복사").click();
  await expect.poll(clipboard).toEqual(values);
  await page.keyboard.press("ControlOrMeta+f");
  await page.keyboard.type("tax");
  await expect(button(dialog, "선택 1개 JSON 복사")).toBeEnabled();
  await page.keyboard.press("ControlOrMeta+Shift+c");
  await expect.poll(clipboard).toEqual(values.slice(1));
  await page.keyboard.type("none");
  await expect(
    dialog.getByRole("button", { name: /JSON 복사/ }),
  ).toBeDisabled();
  expect(seen).toHaveLength(n);
});

test("행 비교 · 키보드만으로 기준 지정, 일치 필드 선택과 복사, 표 복귀", async ({
  page,
  bridge,
}) => {
  const { seen, grid, dialog, open } = await ready(page, bridge);
  const key = (key) => page.keyboard.press(key);
  await open("Local MariaDB");
  await cell(grid, "Q-10012").click();
  await key("Shift+ArrowDown");
  await key("Shift+Enter");
  await expect(button(page, "비교 기준 해제")).toHaveCount(0);
  await key("Escape");
  await cell(grid, "Q-10012").click();
  await key("Shift+Enter");
  await open("Local SQL Server");
  await cell(grid, "Q-10013").click();
  const n = seen.length;
  await key("Shift+Enter");
  const search = dialog.getByRole("textbox");
  await expect(search).toBeFocused();
  await page.keyboard.type("total");
  await key("Enter");
  await expect(button(dialog, "선택 1개 JSON 복사")).toBeEnabled();
  await key("ControlOrMeta+Shift+c");
  await expect
    .poll(() => page.evaluate(() => JSON.parse(window.copied)))
    .toEqual([{ field: "total_krw", baseline: 226500, current: 12000 }]);
  await key("Enter");
  await expect(dialog.locator("tbody input:checked")).toHaveCount(0);
  await key("Escape");
  await expect(search).toHaveValue("");
  await key("Escape");
  await expect(grid).toBeFocused();
  await key("ArrowUp");
  await expect(grid.locator(".current-cell")).toHaveText("Q-10012");
  expect(seen).toHaveLength(n);
});

test("행 비교 · 긴 본문의 변경 부분, 원문과 선택한 필드의 JSON, 포커스 복원", async ({
  page,
  bridge,
}) => {
  await page.setViewportSize({ width: 1024, height: 680 });
  const { w, grid, dialog, open, seen } = await ready(page, bridge);
  await open("Local PostgreSQL", "public.orders");
  await button(w, "콘솔 열기").click();
  const editor = w.getByLabel("쿼리 편집기");
  await editor.press("ControlOrMeta+a");
  await page.keyboard.insertText(
    "SELECT order_no, repeat('접수 ',12000) || CASE WHEN id=12 THEN 'A186' ELSE 'B287' END || repeat(' 정상',2000) AS payload FROM public.orders WHERE id IN (12,13) ORDER BY id",
  );
  await editor.press("ControlOrMeta+Enter");
  await cell(grid, "Q-10012").click();
  const n = seen.length;
  const key = (text) => page.keyboard.press(text);
  await key("Shift+Enter");
  await key("ArrowDown");
  await key("Shift+Enter");
  const row = dialog.getByRole("row").filter({ hasText: "payload" });
  await expect(row.locator("td mark")).toHaveText(["A186", "B287"]);
  expect((await row.textContent()).length).toBeLessThan(400);
  await page.keyboard.type("B287");
  await key("Enter");
  await key("ControlOrMeta+Shift+c");
  const text = (code) => "접수 ".repeat(12000) + code + " 정상".repeat(2000);
  await expect
    .poll(() => page.evaluate(() => JSON.parse(window.copied)))
    .toEqual([
      { field: "payload", baseline: text("A186"), current: text("B287") },
    ]);
  const expand = button(dialog, "현재 payload 전체 보기");
  await expand.click();
  const full = page.getByRole("dialog", { name: "필드 전체 보기" });
  await expect(full.locator("mark")).toHaveText("B287");
  await expect(full.locator("mark")).toBeInViewport();
  await expect(full.locator("pre")).toHaveCSS("white-space", "pre");
  await button(full, "원문 복사").click();
  await expect
    .poll(() => page.evaluate(() => window.copied))
    .toBe(text("B287"));
  await key("Escape");
  await expect(expand).toBeFocused();
  await expect(dialog.getByRole("textbox")).toHaveValue("B287");
  await key("Escape");
  await expect(button(dialog, "선택 1개 JSON 복사")).toBeEnabled();
  await key("Escape");
  await expect(grid).toBeFocused();
  expect(seen).toHaveLength(n);
});

test("행 비교 · 서로 다른 주문 필드명은 자동으로 합치지 않고 양쪽 값을 찾는다", async ({
  page,
  bridge,
}) => {
  const { seen, grid, dialog, open, choose } = await ready(page, bridge);
  await open("Local MySQL");
  await cell(grid, "Q-10012").click();
  await choose("비교 기준으로 지정");
  await open("Local MongoDB");
  await cell(grid, "Q-10012").click();
  const n = seen.length;
  await choose("기준 행과 비교");
  const rows = dialog.locator("tbody tr");
  await expect(rows).toHaveCount(2);
  await expect(rows.filter({ hasText: "status" }).locator("td")).toHaveText([
    "paid",
    "pending",
  ]);
  await page.keyboard.press("ControlOrMeta+f");
  await page.keyboard.type("total");
  await expect(rows.locator("td")).toHaveText([
    "226500",
    "필드 없음",
    "필드 없음",
    "96000",
  ]);
  await page.keyboard.press("ControlOrMeta+f");
  await page.keyboard.type("Q-10012");
  await expect(rows.locator("th")).toHaveText(["order_no", "orderNo"]);
  await page.keyboard.press("Escape");
  await expect(rows).toHaveCount(2);
  await button(dialog, "한쪽에만 13").click();
  await expect(rows).toHaveCount(13);
  await page.keyboard.press("Escape");
  await expect(grid).toBeFocused();
  expect(seen).toHaveLength(n);
});

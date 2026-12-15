import { randomBytes } from "node:crypto";
import { test, expect } from "./ui-fixture.mjs";

test.use({ viewport: { width: 1024, height: 680 } });
const btn = (root, name) => root.getByRole("button", { name, exact: true });
const work = (page) => page.locator(".workspace:not([hidden])");
const dialog = (page) => page.getByRole("dialog").last();
const cell = (w, name) =>
  w.getByRole("gridcell", { name, exact: true }).first();
const field = (d, name) => d.getByRole("textbox", { name, exact: true });

async function table(page, bridge, engine, name) {
  const p = (await bridge.invoke("add_demos")).find(
    (item) => item.engine === engine,
  );
  const run = (query) =>
    bridge.invoke("run", {
      id: p.id,
      request: {
        action: "execute",
        database: p.database,
        confirmed: true,
        query,
      },
    });
  await page.goto("/");
  const tree = page.locator(".tree");
  await btn(tree, p.name).click();
  await btn(tree, engine === "postgresql" ? "public." + name : name).click();
  const w = work(page);
  await w.getByRole("gridcell").first().waitFor();
  return { w, run };
}

test("선택한 열에서 바로 수정하고 Esc와 저장 후 같은 표에서 탐색한다", async ({
  page,
  bridge,
}) => {
  const { w, run } = await table(page, bridge, "mysql", "products");
  const sku = "UI-" + randomBytes(8).toString("hex");
  const where = "sku = '" + sku + "'";
  await run(
    "INSERT INTO products (sku,name,price,stock) VALUES ('" +
      sku +
      "','판매 중',45.70,17)",
  );
  try {
    const filter = w.getByLabel("필터 조건");
    await filter.fill(where);
    await filter.press("Enter");
    await cell(w, "17").click();
    const grid = w.getByRole("grid"),
      d = dialog(page);
    await grid.press("F2");
    await expect(field(d, "stock")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(grid).toBeFocused();
    await page.keyboard.press("ArrowLeft");
    await btn(w, "선택 항목 편집").click();
    await expect(field(d, "price")).toBeFocused();
    await page.keyboard.insertText("0.004");
    await btn(d, "변경 저장").click();
    await expect(d.getByRole("alert")).toContainText("소수점 아래 2자리");
    await expect(field(d, "price")).toBeFocused();
    expect(
      (await run("SELECT price FROM products WHERE " + where)).rows,
    ).toEqual([["45.70"]]);
    await page.keyboard.insertText("78.40");
    const save = btn(d, "변경 저장");
    const original = await save.boundingBox();
    await btn(d, "변경 비교").click();
    await expect(d.locator(".comparison")).toContainText("78.40");
    const preview = await save.boundingBox();
    expect(Math.abs(original.y - preview.y)).toBeLessThan(1);
    expect(Math.abs(original.x - preview.x)).toBeLessThan(1);
    await btn(d, "변경 저장").click();
    await expect(cell(w, "78.40")).toBeVisible();
    await expect(grid).toBeFocused();
    await page.keyboard.press("ArrowRight");
    await expect(w.locator(".current-cell")).toHaveText("17");
    expect(
      (await run("SELECT price,stock FROM products WHERE " + where)).rows,
    ).toEqual([["78.40", 17]]);
  } finally {
    await run("DELETE FROM products WHERE " + where);
  }
});

test("맨 끝의 NULL 필드와 잠긴 기본 키에서 편집을 시작한다", async ({
  page,
  bridge,
}) => {
  const { w } = await table(page, bridge, "mariadb", "orders");
  await cell(w, "Q-10012").click();
  await page.keyboard.press("End");
  await page.keyboard.press("F2");
  const d = dialog(page);
  await expect(field(d, "note")).toBeFocused();
  await expect(field(d, "note")).toBeInViewport();
  await page.keyboard.press("Escape");
  await page.keyboard.press("Home");
  await page.keyboard.press("F2");
  await expect(field(d, "order_no")).toBeFocused();
  await expect(btn(d, "변경 저장")).toBeDisabled();
  await page.keyboard.insertText("임시 주문");
  await page.keyboard.press("Escape");
  await btn(dialog(page), "변경 버리기").click();
  await expect(w.getByRole("grid")).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(w.locator(".current-cell")).toHaveText("Q-10012");
});

test("변경 비교에서 Esc로 입력을 이어가고 숨긴 열로 바로 이동한다", async ({
  page,
  bridge,
}) => {
  const { w } = await table(page, bridge, "mysql", "orders");
  await cell(w, "Q-10008").click();
  await page.keyboard.press("F2");
  const d = dialog(page);
  const status = field(d, "status"),
    note = field(d, "note");
  await status.fill("확인 중");
  await note.fill("입금 확인 · 2회");
  await note.press("Meta+Enter");
  await expect(btn(d, "편집으로")).toBeFocused();
  await btn(d, "모두 되돌리기").click();
  await expect(btn(d, "변경 저장")).toBeDisabled();
  await expect(btn(d, "초기화 취소")).toBeVisible();
  await page.keyboard.press("Meta+z");
  await expect(status).toHaveValue("확인 중");
  await expect(note).toHaveValue("입금 확인 · 2회");
  await note.press("Meta+Enter");
  await page.keyboard.press("Escape");
  await expect(note).toBeFocused();
  await expect(note).toHaveValue("입금 확인 · 2회");
  const search = d.getByLabel("열 이름 검색");
  await search.fill("note");
  await expect(status).toBeHidden();
  await search.press("Control+Enter");
  await page.keyboard.press("Control+Enter");
  await btn(d, "status 편집").click();
  await expect(status).toBeFocused();
  await expect(status).toHaveValue("확인 중");
  await expect(search).toHaveValue("");
  await page.keyboard.press("Escape");
  await btn(dialog(page), "변경 버리기").click();
  await expect(w.getByRole("grid")).toBeFocused();
});

for (const engine of ["mysql", "mariadb", "sqlserver", "postgresql"]) {
  test(
    engine + " · 기존 행을 바탕으로 NULL과 가격을 보존한 새 행을 추가한다",
    async ({ page, bridge }) => {
      const { w, run } = await table(page, bridge, engine, "products");
      const suffix = randomBytes(7).toString("hex");
      const a = "UI-A" + suffix,
        b = "UI-B" + suffix;
      const where = "sku IN ('" + a + "','" + b + "')";
      await run(
        "INSERT INTO products(sku,name,category,price,stock) VALUES ('" +
          a +
          "','Note',NULL,45.70,17)",
      );
      try {
        const bar = w.getByLabel("필터 조건");
        await bar.fill(where);
        await bar.press("Enter");
        await cell(w, a).click({ button: "right" });
        await page
          .getByRole("menuitem", { name: "이 행으로 새 행 작성" })
          .click();
        const d = dialog(page);
        await expect(field(d, "sku")).toBeFocused();
        await expect(field(d, "id")).toHaveCount(0);
        await expect(d.getByLabel("category 값 설정")).toHaveValue("null");
        await field(d, "price").fill("24900.567");
        await btn(d, "변경 비교").click();
        await expect(d.getByRole("alert")).toContainText(
          "price · 소수점 아래 2자리",
        );
        await expect(field(d, "price")).toBeFocused();
        await field(d, "price").fill("45.70");
        await btn(d, "모두 비우기").click();
        await expect(field(d, "sku")).toHaveValue("");
        await btn(d, "초기화 취소").click();
        await expect(field(d, "sku")).toHaveValue(a);
        await expect(d.getByLabel("category 값 설정")).toHaveValue("null");
        await field(d, "stock").fill("9개");
        await btn(d, "변경 비교").click();
        await expect(field(d, "stock")).toBeFocused();
        await expect(d.getByRole("alert")).toContainText("stock · 정수");
        await page.keyboard.insertText("17");
        await expect(d.getByRole("alert")).toHaveCount(0);
        if (engine !== "sqlserver") {
          await btn(d, "변경 비교").click();
          await btn(d, "행 추가").click();
          await expect(d.getByRole("alert")).toContainText("이미 사용 중인 키");
          await expect(field(d, "sku")).toBeFocused();
          await page.keyboard.insertText(b);
          await expect(field(d, "sku")).toHaveValue(b);
        } else await field(d, "sku").fill(b);
        await field(d, "name").fill("Note XL");
        await btn(d, "변경 비교").click();
        await expect(d.locator(".comparison")).toContainText("45.70");
        await expect(d.locator(".comparison")).toContainText("NULL");
        await expect(
          d.getByRole("button", { name: "id 편집", exact: true }),
        ).toHaveCount(0);
        await btn(d, "행 추가").click();
        await expect(cell(w, b)).toBeVisible();
        const { rows } = await run(
          "SELECT id,sku,name,category,price,stock FROM products WHERE " +
            where +
            " ORDER BY sku",
        );
        expect(rows.map((r) => r.slice(1))).toEqual([
          [a, "Note", null, "45.70", 17],
          [b, "Note XL", null, "45.70", 17],
        ]);
        expect(rows[0][0]).not.toBe(rows[1][0]);
        await btn(page, "새 행 보기").click();
        await expect(cell(work(page), b)).toBeVisible();
        await expect(work(page).locator(".result-count")).toHaveText("1행");
        await expect(work(page).getByLabel("필터 조건")).toHaveText(
          new RegExp(" = " + rows[1][0] + "$"),
        );
        await page.keyboard.press("Meta+1");
        await expect(bar).toHaveText(where);
        await expect(cell(w, a)).toBeVisible();
        await cell(w, a).click();
        await btn(w, "선택 항목 삭제").click();
        await run("UPDATE products SET stock=46 WHERE sku = '" + a + "'");
        await btn(d, "행 삭제").click();
        await expect(btn(d, "행 삭제")).toBeDisabled();
        await btn(d, "닫고 다시 조회").click();
        await expect(cell(w, "46")).toBeVisible();
        await expect(w.getByRole("grid")).toBeFocused();
      } finally {
        await run("DELETE FROM products WHERE " + where);
      }
    },
  );
}

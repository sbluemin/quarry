import { randomBytes } from "node:crypto";
import { test, expect } from "./ui-fixture.mjs";

const button = (container, name) =>
  container.getByRole("button", { name, exact: true });
const cell = (container, name) =>
  container.getByRole("gridcell", { name, exact: true });

for (const engine of ["mysql", "mariadb", "sqlserver", "postgresql"]) {
  test(
    engine + " · browse, edit, run SQL, confirm writes and delete",
    async ({ page, bridge }) => {
      const profiles = await bridge.invoke("add_demos");
      const profile = profiles.find((p) => p.engine === engine);
      const sku = "UI-" + randomBytes(8).toString("hex");
      const where = "sku = '" + sku + "'";
      const query = (sql, confirmed = false) =>
        bridge.invoke("run", {
          id: profile.id,
          request: {
            action: "execute",
            database: profile.database,
            query: sql,
            confirmed,
          },
        });
      const checkStock = async () =>
        (await query("SELECT stock FROM products WHERE " + where)).rows;

      await page.goto("/");
      const tree = page.locator(".tree");
      const work = page.locator(".workspace:not([hidden])");
      await tree
        .locator(".source-row .node")
        .filter({ hasText: profile.name })
        .click();
      await button(
        tree,
        engine === "postgresql" ? "public.orders" : "orders",
      ).click();
      await expect(
        work.getByRole("columnheader", { name: "order_no" }),
      ).toBeVisible();
      await button(work, "다음 페이지").click();
      await expect(work.locator(".result-foot b")).toContainText("101");
      await button(work, "구조").click();
      await expect(cell(work, "PK")).toBeVisible();

      await button(
        tree,
        engine === "postgresql" ? "public.products" : "products",
      ).click();
      const filter = work.getByLabel("필터 조건");
      await filter.fill(where);
      await filter.press("Enter");
      await expect(
        work.getByText("조건과 일치하는 결과가 없습니다."),
      ).toBeVisible();

      try {
        await button(work, "행 추가").click();
        const insert = page.getByRole("dialog", { name: "행 추가" });
        for (const [field, value] of Object.entries({
          sku,
          name: "임시 상품",
          price: "21.40",
          stock: "51",
        })) {
          await insert
            .getByRole("textbox", { name: field, exact: true })
            .fill(value);
        }
        await button(insert, "행 추가").click();
        await expect(insert).toBeHidden();
        await expect(cell(work, "21.40")).toBeVisible();
        await cell(work, sku).click();
        await button(work, "선택 항목 편집").click();
        const edit = page.getByRole("dialog", { name: "행 수정" });
        await edit
          .getByRole("textbox", { name: "name", exact: true })
          .fill("테스트 O'Brien");
        await button(edit, "변경 저장").click();
        await expect(edit).toBeHidden();
        await expect(cell(work, "테스트 O'Brien")).toBeVisible();

        await button(work, "콘솔 열기").click();
        const editor = work.getByLabel("쿼리 편집기");
        const run = async (sql) => {
          await editor.focus();
          await editor.press("ControlOrMeta+a");
          await page.keyboard.insertText(sql);
          await expect(editor).toHaveText(sql);
          await editor.press("ControlOrMeta+Enter");
        };
        await run("SELECT name, price, stock FROM products WHERE " + where);
        await expect(cell(work, "테스트 O'Brien")).toBeVisible();
        await expect(cell(work, "51")).toBeVisible();

        const change = "UPDATE products SET stock = 52 WHERE " + where;
        const dialog = page.getByRole("dialog", { name: "명령 실행 확인" });
        await run(change);
        await expect(dialog.locator("pre")).toHaveText(change);
        await button(dialog, "취소").click();
        expect(await checkStock()).toEqual([[51]]);
        await run(change);
        await button(dialog, "실행").click();
        await expect(work.getByText(/1행 반영/)).toBeVisible();
        expect(await checkStock()).toEqual([[52]]);

        await button(page.locator(".tabstrip"), "products").click();
        await work.getByRole("button", { name: /데이터 새로고침/ }).click();
        // The generated product ID can itself be 52. Check stock on this
        // specific SKU before selecting the row for deletion.
        const row = work.getByRole("row").filter({ has: cell(page, sku) });
        await expect(row).toBeVisible();
        const columns = await work.getByRole("columnheader").allTextContents();
        expect(columns).toContain("stock");
        const stock = row.getByRole("gridcell").nth(columns.indexOf("stock"));
        await expect(stock).toHaveText("52");
        await cell(work, sku).click();
        await button(work, "선택 항목 삭제").click();
        const remove = page.getByRole("dialog", { name: "행 삭제" });
        await button(remove, "행 삭제").click();
        await expect(remove).toBeHidden();
        await expect(
          work.getByText("조건과 일치하는 결과가 없습니다."),
        ).toBeVisible();
        expect(await checkStock()).toEqual([]);
      } finally {
        // Restrict failure cleanup to the test's unique, generated product ID.
        await query("DELETE FROM products WHERE " + where, true);
      }
    },
  );
}

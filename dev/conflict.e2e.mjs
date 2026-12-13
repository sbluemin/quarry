import { randomBytes } from "node:crypto";
import { test, expect } from "./ui-fixture.mjs";

const button = (root, name) =>
  root.getByRole("button", { name, exact: typeof name === "string" });

async function editRecord(page, p, table, filter, sku) {
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.goto("/");
  const tree = page.locator(".tree");
  await button(tree, p.name).click();
  await button(tree, table).click();
  const work = page.locator(".workspace:not([hidden])");
  const field = work.getByLabel("필터 조건");
  await field.fill(filter);
  await field.press("Enter");
  await work.getByRole("gridcell", { name: sku, exact: true }).click();
  await button(work, "선택 항목 편집").click();
  return page.getByRole("dialog");
}

for (const engine of ["mysql", "mariadb", "sqlserver"]) {
  test(
    engine + " · 편집 중 바뀐 재고를 유지하고 입력한 항목만 저장",
    async ({ page, bridge }) => {
      const p = (await bridge.invoke("add_demos")).find(
        (p) => p.engine === engine,
      );
      const sku = "UI-" + randomBytes(8).toString("hex");
      const where = "sku = '" + sku + "'";
      const sql = (query) =>
        bridge.invoke("run", {
          id: p.id,
          request: {
            database: p.database,
            action: "execute",
            query,
            confirmed: true,
          },
        });
      const values = async () =>
        (await sql("SELECT name,price,stock FROM products WHERE " + where))
          .rows[0];
      await sql(
        "INSERT INTO products(sku,name,category,price,stock) VALUES ('" +
          sku +
          "','Cup','glass',12400,21)",
      );
      try {
        const dlg = await editRecord(page, p, "products", where, sku);
        const field = (name) => dlg.getByRole("textbox", { name, exact: true });
        await field("name").fill("유리잔");
        await field("price").fill("10800.50");
        await sql("UPDATE products SET stock=16 WHERE " + where);
        await button(dlg, "변경 비교").click();
        await button(dlg, "변경 저장").click();
        const change = dlg.getByRole("group", { name: "stock" });
        await expect(change).toContainText("16");
        await expect(change.getByRole("button")).toHaveCount(0);
        await button(dlg, "편집에 반영").click();
        await expect(field("stock")).toHaveValue("16");
        await expect(field("name")).toHaveValue("유리잔");
        expect(await values()).toEqual(["Cup", "12400.00", 16]);
        await button(dlg, "변경 비교").click();
        await expect(dlg.locator(".comparison")).not.toContainText("stock");
        await button(dlg, "변경 저장").click();
        await expect(dlg).toHaveCount(0);
        expect(await values()).toEqual(["유리잔", "10800.50", 16]);
      } finally {
        await sql("DELETE FROM products WHERE " + where);
      }
    },
  );
}

test("MongoDB · 겹치는 필드만 선택하고 다른 사용자의 추가·삭제와 정밀도 유지", async ({
  page,
  bridge,
}) => {
  const p = (await bridge.invoke("add_demos")).find(
    (p) => p.engine === "mongodb",
  );
  const id = randomBytes(12).toString("hex");
  const key = { _id: { $oid: id } };
  const doc = {
    ...key,
    orderNo: "UI-" + id,
    status: "new",
    count: 12,
    remove: true,
  };
  const run = (action, req = {}) =>
    bridge.invoke("run", {
      id: p.id,
      request: {
        database: p.database,
        action,
        object: "orders",
        confirmed: true,
        ...req,
      },
    });
  await run("insert", { data: doc });
  try {
    const dlg = await editRecord(
      page,
      p,
      "orders",
      JSON.stringify(key),
      doc.orderNo,
    );
    const input = dlg.getByLabel("Extended JSON");
    await input.fill(JSON.stringify({ ...doc, status: "paid", count: 15 }));
    const latest = {
      ...key,
      orderNo: doc.orderNo,
      status: "sent",
      count: 12,
      price: { $numberDecimal: "3000000000000000.01" },
    };
    await run("update", { key, data: latest });
    await button(dlg, "변경 저장").click();
    await expect(button(dlg, "편집에 반영")).toBeDisabled();
    await button(dlg, /현재 DB.*sent/).click();
    await button(dlg, "편집에 반영").click();
    const merged = { ...latest, count: 15 };
    expect(JSON.parse(await input.inputValue())).toEqual(merged);
    await button(dlg, "변경 저장").click();
    await expect(dlg).toHaveCount(0);
    const read = await run("browse", { filter: JSON.stringify(key) });
    expect(read.documents).toEqual([merged]);
  } finally {
    await run("delete", { key });
  }
});

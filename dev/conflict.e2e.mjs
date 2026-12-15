import { randomBytes } from "node:crypto";
import { test, expect, buttonTab } from "./ui-fixture.mjs";

const button = (root, name) =>
  root.getByRole("button", { name, exact: typeof name === "string" });

async function editRecord(page, p, table, filter, sku) {
  await page.setViewportSize({ width: 1024, height: 680 });
  await page.goto("/");
  const tree = page.locator(".tree");
  await button(tree, p.name).click();
  await button(
    tree,
    p.engine === "postgresql" ? "public." + table : table,
  ).click();
  const work = page.locator(".workspace:not([hidden])");
  const field = work.getByLabel("필터 조건");
  await field.fill(filter);
  await field.press("Enter");
  await work.getByRole("gridcell", { name: sku, exact: true }).click();
  await button(work, "선택 항목 편집").click();
  return page.getByRole("dialog");
}

for (const engine of ["mysql", "mariadb", "sqlserver", "postgresql"]) {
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
    customer: { city: "인천", phone: "old" },
    phones: [
      { type: "업무", number: "555-01" },
      { type: "집", number: "555-02" },
    ],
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
    await input.fill(
      JSON.stringify({
        ...doc,
        status: "paid",
        count: 15,
        customer: { city: "서울", phone: "old" },
        phones: [{ type: "업무", number: "555-98" }, doc.phones[1]],
      }),
    );
    await button(dlg, "변경 비교").click();
    await expect(dlg.locator(".comparison")).toContainText("customer.city");
    await expect(dlg.locator(".comparison")).not.toContainText(
      "customer.phone",
    );
    await expect(dlg.locator(".comparison")).toContainText("phones[0].number");
    const latest = {
      ...key,
      orderNo: doc.orderNo,
      status: "sent",
      customer: { city: "인천", phone: "new" },
      phones: [doc.phones[0], { type: "집", number: "555-65" }],
      count: 12,
      price: { $numberDecimal: "3000000000000000.01" },
    };
    await run("update", { key, data: latest });
    await button(dlg, "변경 저장").click();
    await expect(button(dlg, "편집에 반영")).toBeDisabled();
    await button(dlg, /현재 DB.*sent/).click();
    await expect(
      dlg.getByRole("group", { name: "phones[1].number" }),
    ).toContainText("555-65");
    await expect(
      dlg.getByRole("group", { name: "customer.phone" }).getByRole("button"),
    ).toHaveCount(0);
    await button(dlg, "편집에 반영").click();
    await expect(input).toBeFocused();
    const merged = {
      ...latest,
      count: 15,
      customer: { city: "서울", phone: "new" },
      phones: [{ type: "업무", number: "555-98" }, latest.phones[1]],
    };
    expect(JSON.parse(await input.innerText())).toEqual(merged);
    await run("update", {
      key,
      data: { ...latest, customer: { city: "부산", phone: "new" } },
    });
    await button(dlg, "변경 저장").click();
    await expect(
      dlg.getByRole("group", { name: "customer.city" }),
    ).toBeVisible();
    await button(dlg, /내 입력.*서울/).click();
    await button(dlg, "편집에 반영").click();
    await expect(input).toBeFocused();
    await button(dlg, "변경 저장").click();
    await expect(dlg).toHaveCount(0);
    const read = await run("browse", { filter: JSON.stringify(key) });
    expect(read.documents).toEqual([merged]);
  } finally {
    await run("delete", { key });
  }
});

test("MariaDB · 작은 창에서 다중 충돌을 한눈에 비교하고 같은 값은 다시 쓰지 않음", async ({
  page,
  bridge,
  browserName,
}) => {
  const p = (await bridge.invoke("add_demos")).find(
    (p) => p.engine === "mariadb",
  );
  const sku = "UI-" + randomBytes(8).toString("hex");
  const filter = "sku='" + sku + "'";
  const where = " WHERE " + filter;
  const sql = (query) =>
    bridge.invoke("run", {
      id: p.id,
      request: {
        action: "execute",
        query,
        database: p.database,
        confirmed: true,
      },
    });
  await sql(
    "INSERT INTO products(sku,name,category,price,stock) VALUES ('" +
      sku +
      "','Cup','glass',12400,21)",
  );
  try {
    const dlg = await editRecord(page, p, "products", filter, sku);
    const field = (name) => dlg.getByRole("textbox", { name, exact: true });
    await field("name").fill("아이스 티 보틀 700ml");
    await field("price").fill("13400");
    await field("stock").fill("19");
    await sql(
      "UPDATE products SET name='콜드브루 보틀 700ml',category='주방 · 보관 용기',price=14200,stock=16" +
        where,
    );
    await button(dlg, "변경 저장").click();
    await expect(button(dlg, /현재 DB 콜드브루/)).toBeFocused();
    const review = dlg.locator(".conflict-review");
    expect(
      await review.evaluate(
        (el) =>
          el.scrollHeight <= el.clientHeight &&
          el.scrollWidth <= el.clientWidth,
      ),
    ).toBe(true);
    await page.keyboard.press(buttonTab(browserName));
    await expect(button(dlg, /내 입력 아이스 티/)).toBeFocused();
    await page.keyboard.press("Space");
    await button(dlg, /현재 DB 14200/).click();
    await expect(button(dlg, "편집에 반영")).toBeDisabled();
    await button(dlg, /현재 DB 16/).click();
    await button(dlg, "편집에 반영").click();
    await expect(field("name")).toHaveValue("아이스 티 보틀 700ml");
    await expect(field("category")).toHaveValue("주방 · 보관 용기");
    await expect(field("stock")).toHaveValue("16");
    await expect(field("price")).toHaveValue("14200.00");
    // Someone has now made the exact same remaining edit.
    await sql("UPDATE products SET name='아이스 티 보틀 700ml'" + where);
    const invoke = bridge.invoke;
    let writes = 0;
    bridge.invoke = (cmd, args) => {
      if (args?.request?.action === "update") writes++;
      return invoke(cmd, args);
    };
    await button(dlg, "변경 저장").click();
    await expect(dlg).toHaveCount(0);
    await expect(
      page.getByText("이미 같은 값이 저장되어 있습니다."),
    ).toBeVisible();
    await expect(
      page.getByRole("gridcell", { name: "아이스 티 보틀 700ml" }),
    ).toBeVisible();
    expect(writes).toBe(1);
  } finally {
    await sql("DELETE FROM products" + where);
  }
});

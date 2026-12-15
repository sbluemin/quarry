import { describe, it, expect, vi } from "vitest";
import { CompletionContext, type Completion } from "@codemirror/autocomplete";

import { EditorState, type Transaction } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { DbObject } from "../core";
import type { AssistCatalog } from "./types";
import { sqlAssist, sqlDialect } from "./sql";

function fixture(engine: AssistCatalog["engine"] = "mysql") {
  const server = engine === "sqlserver";
  const dialect = sqlDialect(engine);
  const objects = [
    "orders",
    "customers",
    "order",
    "결제 내역",
    "a]b",
    "my`data",
  ].map((name) => ({
    name,
    schema: server ? "dbo" : engine === "postgresql" ? "public" : "",
    kind: "table",
  }));
  if (engine === "postgresql")
    objects.push({ name: "Monthly Sales", kind: "view", schema: "Warehouse" });
  if (server || engine === "postgresql")
    objects.push({ name: "orders", kind: "view", schema: "audit" });
  const columns = vi.fn(async ({ name, schema }: DbObject) => [
    { name: "id", kind: "bigint", primary: true },
    {
      name:
        schema === "audit"
          ? "event"
          : name === "orders"
            ? "total_krw"
            : "email",
      kind: "varchar(80)",
    },
  ]);
  const assist = sqlAssist({
    engine,
    database: "shop",
    objects,
    columns,
    cached: () => undefined,
  });
  async function complete(marked: string, explicit = false) {
    const pos = marked.indexOf("|");
    const state = EditorState.create({
      doc: marked.replace("|", ""),
      selection: { anchor: pos },
      extensions: [dialect.language],
    });
    const result = await assist(new CompletionContext(state, pos, explicit));
    const options = result?.options ?? [];
    function pick(option?: Completion) {
      if (!option || !result) throw new Error("No suggestion");
      const to = result.to ?? pos;
      if (typeof option.apply === "function") {
        const view = {
          state,
          dispatch: (tr: Transaction) => {
            picked = tr.state ?? state.update(tr).state;
          },
        } as EditorView;
        let picked = state;
        option.apply(view, option, result.from, to);
        return picked;
      }
      return state.update({
        changes: {
          from: result.from,
          to,
          insert: option.apply ?? option.label,
        },
      }).state;
    }
    const find = (label: string) => options.find((o) => o.label === label);
    return {
      options,
      find,
      pick,
      insert: (label: string) => pick(find(label)).doc.toString(),
    };
  }
  return { columns, complete };
}

describe("SQL assist", () => {
  it("completes PostgreSQL schemas, quoted names, functions and aliases", async () => {
    const { complete } = fixture("postgresql");
    expect((await complete("SELECT * FROM mon|")).insert("Monthly Sales")).toBe(
      'SELECT * FROM "Warehouse"."Monthly Sales"',
    );
    expect((await complete("SELECT * FROM public.|")).insert("order")).toBe(
      'SELECT * FROM public."order"',
    );
    const audit = await complete("SELECT a.| FROM audit.orders AS a");
    expect(audit.find("event")).toBeTruthy();
    expect(audit.find("total_krw")).toBeUndefined();
    const list = await complete("SELECT DAT|");
    expect(list.find("DATE_TRUNC")?.type).toBe("function");
    expect(list.find("IFNULL")).toBeUndefined();
  });
  it.each(["mysql", "mariadb", "sqlserver", "postgresql"] as const)(
    "suggests %s tables and columns in context, only describing the right table",
    async (engine) => {
      const { columns, complete } = fixture(engine);
      const tables = await complete("SELECT * FROM ord|");
      expect(tables.find("orders")?.type).toBe("class");
      expect(tables.find("WHERE")).toBeUndefined();
      expect(columns).not.toHaveBeenCalled();
      const list = await complete(
        "SELECT o.| FROM orders AS o JOIN customers c ON c.id = o.customer_id;",
      );
      expect(list.options.map((o) => o.label)).toEqual(["id", "total_krw"]);
      expect(list.find("id")?.detail).toContain("bigint · PK");
      expect(columns).toHaveBeenCalledTimes(1);
      expect(list.insert("total_krw")).toContain("SELECT o.total_krw FROM");
    },
  );

  it("resolves qualified names and aliases in the current query, including subqueries", async () => {
    const { complete } = fixture();
    for (const sql of [
      "SELECT * FROM customers o; SELECT o.| FROM `shop`.`orders` o",
      "SELECT * FROM orders AS O WHERE O.|",
      "SELECT COUNT(o.|) FROM orders AS o",
      "SELECT o.| FROM orders o UNION SELECT o.id FROM customers o",
      "SELECT * FROM customers o WHERE id IN (SELECT o.| FROM orders o)",
      "SELECT * FROM orders o WHERE id IN (SELECT id FROM customers o) AND o.|",
      "SELECT * FROM customers AS c, orders AS o WHERE o.|",
    ])
      expect(
        (await complete(sql)).options.map((o) => o.label),
        sql,
      ).toEqual(["id", "total_krw"]);
  });

  it("qualifies JOIN columns when aliases are available and quotes unsafe names", async () => {
    const { complete } = fixture();
    const list = await complete(
      "SELECT em| FROM orders o JOIN customers c ON c.id=o.customer_id",
    );
    expect(list.insert("email")).toContain("SELECT c.email FROM");
    const table = await complete("SELECT * FROM |");
    expect(table.insert("order")).toBe("SELECT * FROM `order`");
    expect(table.insert("결제 내역")).toBe("SELECT * FROM `결제 내역`");
    expect(table.insert("my`data")).toBe("SELECT * FROM `my``data`");
    expect(
      (await complete("SELECT * FROM `or|` WHERE id=1")).insert("orders"),
    ).toBe("SELECT * FROM `orders` WHERE id=1");
    expect(
      (await complete("SELECT * FROM `or| WHERE id=1")).insert("orders"),
    ).toBe("SELECT * FROM `orders` WHERE id=1");
  });

  it("distinguishes SQL Server schemas and accepts bracketed identifiers", async () => {
    const { complete } = fixture("sqlserver");
    const tables = await complete("SELECT * FROM dbo.|");
    expect(tables.insert("a]b")).toBe("SELECT * FROM dbo.[a]]b]");
    expect(tables.insert("orders")).toBe("SELECT * FROM dbo.orders");
    const other = await complete(
      "SELECT [a].[ev|] FROM [audit].[orders] AS [a]",
    );
    expect(other.insert("event")).toBe(
      "SELECT [a].[event] FROM [audit].[orders] AS [a]",
    );
    expect(other.find("total_krw")).toBeUndefined();
  });

  it("does not complete comments, strings, unrelated aliases or foreign databases", async () => {
    const { complete, columns } = fixture();
    for (const sql of [
      "SELECT * FROM orders -- customer|",
      "SELECT * FROM orders WHERE id = 'x; FROM orders o|'",
      "SELECT * FROM orders /* o.| */",
      "SELECT * FROM orders o; SELECT o.|",
      "SELECT * FROM another.orders o WHERE o.|",
      "SELECT 'FROM orders o' WHERE o.|",
    ])
      expect((await complete(sql, true)).options, sql).toEqual([]);
    expect(columns).not.toHaveBeenCalled();
  });

  it("offers useful dialect-specific snippets with editable fields", async () => {
    for (const engine of [
      "mysql",
      "mariadb",
      "sqlserver",
      "postgresql",
    ] as const) {
      const { complete } = fixture(engine);
      const list = await complete("SEL|");
      const select = list.pick(list.find("SELECT … FROM"));
      expect(select.doc.toString()).toContain(
        engine === "sqlserver" ? "TOP (100)" : "LIMIT 100",
      );
      const range = select.selection.main;
      expect(select.sliceDoc(range.from, range.to)).toBe("table_name");
      const sum = list.pick(list.find("SUM"));
      expect(sum.sliceDoc(sum.selection.main.from, sum.selection.main.to)).toBe(
        "column",
      );
      expect(list.find(engine === "sqlserver" ? "GETDATE" : "NOW")?.type).toBe(
        "function",
      );
    }
  });

  it("replaces a whole keyword at the caret and leaves existing function arguments alone", async () => {
    const { complete } = fixture();
    expect((await complete("SELECT SE|LECT")).insert("SELECT")).toBe(
      "SELECT SELECT",
    );
    expect(
      (await complete("|SELECT id FROM orders", true)).insert("SELECT"),
    ).toBe("SELECT id FROM orders");
    expect((await complete("SELECT SU|M(total)")).insert("SUM")).toBe(
      "SELECT SUM(total)",
    );
    expect((await complete("SELECT * FROM or|ders")).insert("orders")).toBe(
      "SELECT * FROM orders",
    );
    expect(
      (await complete("SELECT * FROM orders o WHERE o.|total_krw")).insert(
        "id",
      ),
    ).toBe("SELECT * FROM orders o WHERE o.id");
  });

  it("keeps Enter available after complete words, with manual assist always accessible", async () => {
    const { complete } = fixture();
    for (const sql of [
      "SELECT |",
      "SELECT|",
      "SELECT * FROM orders|",
      "SELECT * FROM orders WHERE |",
      "SELECT * FROM orders WHERE id|",
    ]) {
      expect((await complete(sql)).options, sql).toEqual([]);
      expect((await complete(sql, true)).options.length, sql).toBeGreaterThan(
        0,
      );
    }
    expect((await complete("SELECT * FROM other.dbo.|", true)).options).toEqual(
      [],
    );
  });

  it("keeps keyword suggestions available if metadata cannot be read", async () => {
    const { complete, columns } = fixture();
    columns.mockRejectedValueOnce(new Error("denied"));
    expect(
      (await complete("SELECT * FROM orders WH|")).find("WHERE")?.type,
    ).toBe("keyword");
  });
});

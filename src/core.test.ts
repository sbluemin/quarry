import { describe, it, expect } from "vitest";
import {
  asGrid,
  csv,
  display,
  equality,
  records,
  defaultQuery,
  qualifiedName,
  initialProfile,
} from "./core";
describe("result fidelity", () => {
  const data = {
    columns: ["a", "a", "b"].map((name) => ({ name, kind: "" })),
    rows: [
      ["a,b", "=10/0", '가\n"나"'],
      [null, 123, -50],
    ],
  };
  it("quotes CSV and neutralizes spreadsheet formulas without modifying numbers", () => {
    expect(csv(data)).toEqual(
      '\ufeff"a","a_2","b"\r\n"a,b","\'=10/0","가\n""나"""\r\n,"123","-50"',
    );
  });
  it("preserves duplicate column values in JSON", () => {
    expect(records(data)[0]).toEqual({ a: "a,b", a_2: "=10/0", b: '가\n"나"' });
  });
  it("uses identical CSV and JSON names even if a generated suffix collides", () => {
    const joined = {
      columns: ["id", "id", "id_2", "id"].map((name) => ({ name, kind: "" })),
      rows: [[2, 8, 4, 12]],
    };
    const keys = Object.keys(records(joined)[0]);
    expect(keys).toEqual(["id", "id_2", "id_2_2", "id_3"]);
    expect(csv(joined).split("\r\n")[0]).toBe(
      "\ufeff" + keys.map((k) => JSON.stringify(k)).join(","),
    );
  });
  it("keeps EJSON precision and distinguishes absent fields from null", () => {
    const big = { $numberLong: "9223372036854775807" };
    const grid = asGrid(
      { columns: [], rows: [], documents: [{ n: big }, { other: null }] },
      true,
    );
    expect(grid.rows).toEqual([
      [big, undefined],
      [undefined, null],
    ]);
    expect(display(grid.rows[0][0])).toBe(big.$numberLong);
  });
});
describe("queries", () => {
  it("qualifies each component individually and leaves Redis keys unchanged", () => {
    const object = {
      schema: "ops]",
      name: "a.b]" + String.fromCharCode(96),
      kind: "table",
    };
    expect(qualifiedName("sqlserver", "sales]", object)).toBe(
      "[sales]]].[ops]]].[a.b]]`]",
    );
    expect(qualifiedName("mysql", "sales`", object)).toBe("`sales```.`a.b]```");
    expect(qualifiedName("mongodb", "sales", object)).toBe(
      "sales." + object.name,
    );
    expect(qualifiedName("redis", "0", object)).toBe(object.name);
  });
  it("generates dialect-specific console queries", () => {
    expect(
      defaultQuery(initialProfile("sqlserver"), {
        schema: "s",
        kind: "table",
        name: "q]",
      }),
    ).toContain("[s].[q]]]");
    expect(
      defaultQuery(initialProfile("redis"), {
        schema: "",
        kind: "hash",
        name: "a b",
      }),
    ).toBe('TYPE "a b"');
  });
  it("escapes identifiers and literals for cell filters", () => {
    expect(equality("sqlserver", "x]", "O'Brien")).toBe("[x]]] = N'O''Brien'");
    expect(equality("mysql", "x", null)).toContain(" IS NULL");
    expect(equality("mariadb", "x", "a\\'")).toBeNull();
    expect(equality("mysql", "x", "a'; DELETE FROM x")).toBeNull();
    expect(JSON.parse(equality("mongodb", "col", { $gt: 2 })!)).toEqual({
      col: { $eq: { $gt: 2 } },
    });
  });
});

it("uses PostgreSQL schema names and native boolean literals", () => {
  const p = initialProfile("postgresql");
  expect(p.port).toBe(5432);
  const table = { name: 'Order"s', schema: "archive", kind: "table" };
  expect(qualifiedName("postgresql", "demo", table)).toBe(
    '"archive"."Order""s"',
  );
  expect(defaultQuery(p, table)).toBe(
    'SELECT *\nFROM "archive"."Order""s"\nLIMIT 100;',
  );
  expect(equality("postgresql", "blob", "0x001AFF", "bytea")).toBe(
    `"blob" = pg_catalog.decode('001AFF', 'hex')`,
  );
  expect(equality("postgresql", "blob", "0x'--", "bytea")).toBeNull();
  expect(equality("postgresql", "note", "0x00", "text")).toBe(
    `"note" = '0x00'`,
  );
  expect(
    equality("postgresql", "price", "9007199254740993.0001", "numeric(28,4)"),
  ).toBe('"price" = 9007199254740993.0001');
  expect(equality("postgresql", "doc", "{}", "json")).toBeNull();
  expect(equality("postgresql", "active", true)).toBe('"active" = TRUE');
});

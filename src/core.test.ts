import { describe, it, expect } from "vitest";
import {
  asGrid,
  csv,
  display,
  equality,
  records,
  defaultQuery,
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
      '\ufeff"a","a","b"\r\n"a,b","\'=10/0","가\n""나"""\r\n,"123","-50"',
    );
  });
  it("preserves duplicate column values in JSON", () => {
    expect(records(data)[0]).toEqual({ a: "a,b", a_2: "=10/0", b: '가\n"나"' });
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

import { describe, it, expect } from "vitest";
import { equality, type Column } from "./core";
import {
  composeFilter,
  sqlInList,
  defaultChart,
  remapChart,
  selectedRows,
  referenceLinks,
  canExportCommand,
} from "./resultState";

describe("Cell filters", () => {
  it("preserves SQL precedence and keeps NULL rows when excluding a non-null value", () => {
    const value = equality("sqlserver", "s]", "O'Brien")!;
    const nil = equality("sqlserver", "s]", null)!;
    expect(
      composeFilter("sqlserver", "x = 1 OR y = 2", value, "and", nil),
    ).toBe("(x = 1 OR y = 2) AND ([s]]] = N'O''Brien')");
    expect(composeFilter("sqlserver", "", value, "exclude", nil)).toBe(
      "(NOT ([s]]] = N'O''Brien') OR [s]]] IS NULL)",
    );
    expect(composeFilter("sqlserver", "", nil, "exclude", nil)).toBe(
      "[s]]] IS NOT NULL",
    );
    expect(composeFilter("sqlserver", "x = 1", value, "replace", nil)).toBe(
      value,
    );
  });
  it("keeps extended JSON and integer tokens unchanged through composition", () => {
    const id = '{"x":9007199254740993}';
    const filter = composeFilter("mongodb", id, '{"x":{"$eq":1}}', "or", null);
    expect(filter).toContain(id);
    expect(
      JSON.parse(
        composeFilter("mongodb", filter, '{"x":{"$eq":2}}', "exclude", null),
      ).$and[1],
    ).toEqual({ $nor: [{ x: { $eq: 2 } }] });
  });
});
describe("Result state", () => {
  it("remaps by column and numeric type across reordered results, rejects missing metrics", () => {
    const columns: Column[] = [
      { name: "channel", kind: "text" },
      { name: "n", kind: "int" },
      { name: "n", kind: "double" },
    ];
    const chart = { ...defaultChart(columns), metric: 2, ascending: true };
    expect(
      remapChart(chart, columns, [
        columns[1],
        { name: "n", kind: "decimal" },
        columns[0],
      ]),
    ).toEqual({ group: 2, metric: 1, ascending: true });
    expect(remapChart(chart, columns, columns.slice(0, 2))).toBeUndefined();
    expect(
      remapChart(chart, columns, [
        ...columns.slice(0, 2),
        { name: "n", kind: "text" },
      ]),
    ).toBeUndefined();
  });
  it("includes both ends of a reverse selection", () => {
    expect(
      selectedRows(
        { columns: [], rows: [[], [], [], []] },
        { row: 1, anchor: { row: 3 } },
      ),
    ).toEqual({ start: 1, stop: 4 });
  });
  it("only offers supported MongoDB cursors and never replays Redis commands", () => {
    expect(canExportCommand("mongodb", '{"find":"x"}')).toBe(true);
    expect(canExportCommand("mongodb", '{"find":"x","tailable":true}')).toBe(
      false,
    );
    expect(canExportCommand("mongodb", '{"count":"x"}')).toBe(false);
    expect(canExportCommand("redisCluster", "GET value")).toBe(false);
  });
});

describe("IN list copy", () => {
  function column(kind: string, ...values: unknown[]) {
    return { columns: [{ name: "id", kind }], rows: values.map((v) => [v]) };
  }
  it("retains numeric precision, quotes and zero-prefixed text and drops duplicates in order", () => {
    expect(
      sqlInList("mysql", column("bigint", 2, "9007199254740993", 2)),
    ).toEqual({ text: "IN (2, 9007199254740993)", count: 2 });
    expect(
      sqlInList("mariadb", column("decimal(30,4)", "-2.0001", "0.3000"))?.text,
    ).toBe("IN (-2.0001, 0.3000)");
    expect(
      sqlInList("sqlserver", column("nvarchar", "001", "O'Brien", "서울"))
        ?.text,
    ).toBe("IN (N'001', N'O''Brien', N'서울')");
  });
  it("does not offer a partial or ambiguous list", () => {
    for (const value of [null, undefined, "a';", "a\\b", {}, ["x"]]) {
      expect(sqlInList("mysql", column("text", "A", value))).toBeUndefined();
    }
    expect(sqlInList("mongodb", column("number", 1, 2))).toBeUndefined();
    expect(
      sqlInList("mysql", column("varbinary", "0x1", "0x2")),
    ).toBeUndefined();
    expect(sqlInList("mysql", column("int", 1))).toBeUndefined();
    expect(
      sqlInList(
        "mysql",
        column(
          "text",
          ...Array.from({ length: 30 }, (_, i) => "한".repeat(1000) + i),
        ),
      ),
    ).toBeUndefined();
  });
});

describe("declared foreign keys", () => {
  const key = {
    name: "account_fk",
    schema: "dbo",
    table: "accounts",
    columns: [
      { source: "account", target: "id" },
      { source: "tenant", target: "org]id" },
    ],
  };
  const data = {
    columns: [
      { name: "account", kind: "bigint" },
      { name: "tenant", kind: "text" },
    ],
    rows: [
      ["9007199254740993", "d'Art"],
      [1, null],
      [1, "a';"],
      [null, 1],
    ],
  };
  it("quotes and combines every component in both dialects", () => {
    for (const col of [0, 1]) {
      expect(
        referenceLinks("sqlserver", [key], data, { row: 0, col })[0].filter,
      ).toBe("[id] = 9007199254740993 AND [org]]id] = N'd''Art'");
      expect(
        referenceLinks("mysql", [key], data, { row: 0, col })[0].filter,
      ).toBe("\x60id\x60 = 9007199254740993 AND \x60org]id\x60 = 'd''Art'");
    }
  });
  it("does not infer a link or silently drop an invalid component", () => {
    for (const row of [1, 2, 3])
      expect(referenceLinks("mariadb", [key], data, { row, col: 1 })).toEqual(
        [],
      );
    expect(referenceLinks("mysql", [], data, { row: 0, col: 0 })).toEqual([]);
    expect(
      referenceLinks(
        "mysql",
        [key],
        { ...data, columns: data.columns.slice(0, 1) },
        { row: 0, col: 0 },
      ),
    ).toEqual([]);
    expect(
      referenceLinks(
        "mysql",
        [key],
        {
          ...data,
          columns: [data.columns[0], { name: "tenant", kind: "varbinary(16)" }],
        },
        { row: 0, col: 0 },
      ),
    ).toEqual([]);
  });
});

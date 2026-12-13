import { describe, it, expect } from "vitest";
import { equality, type Column } from "./core";
import {
  composeFilter,
  defaultChart,
  remapChart,
  selectedRows,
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

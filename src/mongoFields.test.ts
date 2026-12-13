import { test, expect } from "vitest";
import { asGrid } from "./core";
import { mongoFields } from "./mongoFields";
import { chartTotals, summarize } from "./grid-summary";

test("metadata only, bounded dotted paths through arrays, no EJSON internals", () => {
  const documents = [
    {
      customer: { city: "sensitive name", id: { $oid: "abc" } },
      items: [{ price: null }, { price: 3, sku: "sample" }],
      date: { $date: "2026-01-01" },
      a: { "literal.dot": 1 },
    },
  ];
  const { columns } = asGrid({ columns: [], rows: [], documents }, true);
  const hints = mongoFields(columns, documents);
  expect(columns).toHaveLength(4);
  expect(hints.map((x) => x.name)).toEqual([
    "customer",
    "items",
    "date",
    "a",
    "customer.city",
    "customer.id",
    "items.price",
    "items.sku",
  ]);
  expect(hints.find((x) => x.name === "items.price")?.kind).toBe("number");
  expect(JSON.stringify(hints)).not.toContain("sensitive name");
  expect(
    mongoFields(
      [],
      [
        {
          fields: Object.fromEntries(
            Array.from({ length: 10000 }, (_, i) => [String(i), 0]),
          ),
        },
      ],
    ),
  ).toHaveLength(256);
});
test("type-aware chart and selection agree on decimal amounts and ignore text in mixed BSON", () => {
  const documents = [
    {
      a: { $numberLong: "9223372036854775807" },
      total: { $numberDecimal: "9223372036854775807.25" },
    },
    { a: { $numberLong: "1" }, total: { $numberDouble: "0.5" } },
    { a: "7", total: "003" },
  ];
  const grid = asGrid({ columns: [], rows: [], documents }, true);
  expect(grid.columns.map((col) => col.kind)).toEqual(["int64", "decimal128"]);
  const stats = summarize(grid, { top: 0, left: 1, bottom: 2, right: 1 });
  expect(stats.stats?.sum).toBe("9223372036854775807.75");
  expect(
    chartTotals(
      grid.rows.map((row) => ["all", ...row]),
      0,
      2,
      false,
      true,
    ).bars[0].total,
  ).toBe(stats.stats?.sum);
});

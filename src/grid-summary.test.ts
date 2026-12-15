import { expect, test } from "vitest";
import {
  chartTotals,
  grouped,
  groupedHit,
  numeric,
  summarize,
} from "./grid-summary";

test("PostgreSQL numeric arrays use the original array text", () => {
  expect(numeric("numeric(12,2)")).toBe(true);
  for (const type of ["numeric(12,2)[]", "integer[]", "double precision[]"])
    expect(numeric(type)).toBe(false);
});

function column(kind: string, values: unknown[]) {
  return summarize(
    { columns: [{ name: "n", kind }], rows: values.map((v) => [v]) },
    { top: 0, bottom: values.length - 1, left: 0, right: 0 },
  );
}

test("selection statistics keep exact decimals and SQL BIGINTs", () => {
  expect(
    column("decimal(20, 4)", [
      "9007199254740993.2",
      "-9007199254740993",
      "0.10",
    ]).stats,
  ).toEqual({
    sum: "0.3",
    average: "0.1",
    rounded: false,
    min: "-9007199254740993",
    max: "9007199254740993.2",
  });
  expect(column("bigint unsigned", ["9007199254740993", 1]).stats?.sum).toBe(
    "9007199254740994",
  );
  expect(column("double", [0.1, 0.2, 1e-8]).stats?.sum).toBe("0.30000001");
  expect(column("float", [1e21, 1]).stats?.sum).toBe("1000000000000000000001");
  expect(column("int", [0, 0, -2]).stats).toMatchObject({
    average: "-0.666667",
    rounded: true,
  });
});

test("counts exclude nulls, absent values, textual numbers and non-numeric documents", () => {
  expect(column("text", ["010", "", false, null, undefined])).toEqual({
    count: 0,
    nulls: 1,
    missing: 1,
    stats: null,
  });
  expect(
    column("object", [
      { $numberLong: "-1" },
      { $numberDecimal: "9.9" },
      { $numberDouble: "NaN" },
      { $date: "123" },
      { $numberLong: "1", more: true },
    ]),
  ).toMatchObject({ count: 2, stats: { sum: "8.9", average: "4.45" } });
});

test("statistics are limited to the highlighted rectangle", () => {
  const result = summarize(
    {
      columns: ["n", "a", "b"].map((name) => ({ name, kind: "int" })),
      rows: [
        [1, 2, 3],
        [4, 5, 6],
        [7, 8, null],
      ],
    },
    { top: 1, bottom: 2, left: 1, right: 2 },
  );
  expect(result).toMatchObject({
    count: 3,
    nulls: 1,
    stats: { sum: "19", min: "5", max: "8" },
  });
});

test("chart sums, rank and labels agree down to the last digit", () => {
  const data = [
    ["A", "9999999999999999.95"],
    ["A", "-9999999999999999.92"],
    ["B", "9007199254740992"],
    ["C", "9007199254740993"],
    ["D", "-1.5"],
    ["E", null],
    ["F", 0],
  ];
  const { bars, count, zero } = chartTotals(data, 0, 1, false);
  expect(count).toBe(5);
  expect(bars.map((b) => b.total)).toEqual([
    "9007199254740993",
    "9007199254740992",
    "0.03",
    "0",
    "-1.5",
  ]);
  expect(bars.map((b) => b.sign)).toEqual([1, 1, 1, 0, -1]);
  expect(Number.isFinite(zero)).toBe(true);
  expect(chartTotals(data, 0, 1, true).bars.map((b) => b.key)).toEqual(
    bars.map((b) => b.key).reverse(),
  );
  expect(chartTotals(data, 0, -1, false).bars[0].total).toBe("2");
});
test("huge decimals, absent values, empty and zero-only pages have finite bar geometry", () => {
  const chart = chartTotals(
    [
      ["a", "1e6000"],
      ["b", { $numberDecimal: "-1e6000" }],
    ],
    0,
    1,
    false,
  );
  expect(chart.zero).toBe(50);
  expect(chart.bars.map((b) => b.width)).toEqual([50, 50]);
  expect(chartTotals([], 0, 1, false).bars).toEqual([]);
  expect(chartTotals([["x", 0]], 0, 1, false).bars[0]).toMatchObject({
    width: 0,
    total: "0",
  });
});
test("grouping preserves decimals, signs, precision, padding and non-decimal text", () => {
  for (const [raw, expected] of [
    ["1234", "1,234"],
    ["-9007199254740993.0300", "-9,007,199,254,740,993.0300"],
    ["-0.0020", "-0.0020"],
    ["+000100.2e-10", "+000,100.2e-10"],
    ["3.33e-20", "3.33e-20"],
    ["NULL", "NULL"],
    ["1234abc", "1234abc"],
  ])
    expect(grouped(raw)).toBe(expected);
});
test("raw and formatted hits highlight the same digits in a large decimal", () => {
  const raw = "-9007199254740993.0300";
  const shown = grouped(raw);
  for (const [term, match] of [
    [raw, shown],
    [shown, shown],
    ["71992", "7,199,2"],
    ["740", "740"],
    ["0,993.0", "0,993.0"],
    ["0993.0300", "0,993.0300"],
  ]) {
    const hit = groupedHit(raw, shown, term)!;
    expect(shown.slice(hit.start, hit.end)).toBe(match);
  }
  expect(groupedHit(raw, shown, "9,93.0")).toBeUndefined();
});

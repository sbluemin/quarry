import { expect, test } from "vitest";
import { summarize } from "./grid-summary";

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

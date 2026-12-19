import { expect, test } from "vitest";
import { buildChart, chartColumns, suggestedLabel } from "./chart";
import { asGrid, csv, records, type Doc } from "./core";
import { rangeData, remapChart } from "./resultState";

const mongo = (documents: Doc[]) =>
  asGrid({ documents, columns: [], rows: [] }, true);

test("selecting only a later duplicate retains the same name everywhere", () => {
  const columns = ["id", "id", "id_2", "amount"].map((name) => ({
    name,
    kind: "bigint",
  }));
  const data = asGrid(
    {
      columns,
      rows: [
        [1, 5, 20, 100],
        [2, 5, 23, 75],
      ],
      documents: [],
    },
    false,
  );
  expect(data.columns.map((col) => col.name)).toEqual([
    "id",
    "id_3",
    "id_2",
    "amount",
  ]);
  expect(columns.map((col) => col.name)).toEqual([
    "id",
    "id",
    "id_2",
    "amount",
  ]);
  const area = rangeData(data, { row: 1, col: 1, anchor: { row: 0, col: 1 } });
  expect(csv(area)).toBe('\ufeff"id_3"\r\n"5"\r\n"5"');
  expect(records(area)).toEqual([{ id_3: 5 }, { id_3: 5 }]);
  const settings = { group: 1, metric: 3, ascending: false };
  expect(records(buildChart(data, data.columns, settings).toGrid())).toEqual([
    { id_3: 5, "amount 합계": 175 },
  ]);
  expect(remapChart(settings, data.columns, columns.slice(1))).toBeUndefined();
});

test("edge spaces are visible on screen and kept verbatim in exported keys", () => {
  const data = {
    columns: [
      { name: "fee", kind: "int" },
      { name: "fee ", kind: "int" },
    ],
    rows: [
      [1, 2],
      [1, 4],
    ],
  };
  const chart = buildChart(data, data.columns, {
    group: 0,
    metric: 1,
    ascending: false,
  });
  expect(chart.measure).toBe('"fee " 합계');
  expect(records(chart.toGrid())).toEqual([{ fee: 1, "fee  합계": 6 }]);
});

test("export includes every ranked group, preserves exact totals and does not alter input", () => {
  const data = {
    columns: [
      { name: "id", kind: "int" },
      { name: "sales", kind: "decimal" },
    ],
    rows: Array.from({ length: 61 }, (_, i) => [i, String(i)]),
  };
  data.rows.push([60, "9007199254740993.01"]);
  const chart = buildChart(data, data.columns, {
    group: 0,
    metric: 1,
    ascending: true,
  });
  expect(chart.bars).toHaveLength(30);
  const rows = chart.toGrid().rows;
  expect(rows).toHaveLength(61);
  expect(rows[0]).toEqual([0, 0]);
  expect(rows.at(-1)).toEqual([60, "9007199254741053.01"]);
  expect(data.rows).toHaveLength(62);
});

test("nested IDs disambiguate duplicate names and never unwind arrays", () => {
  const id = (n: number) => ({ $oid: "67a10002000000000000000" + n });
  const doc = (n: number, amount: string) => ({
    customer: { id: id(n), name: "Kim" },
    items: [{ price: 5 }, { price: 6 }],
    sales: { amount: { $numberDecimal: amount } },
  });
  const docs = [doc(1, "10.20"), doc(2, "50.00"), doc(1, "30.10")];
  const data = mongo(docs);
  const columns = chartColumns(data, docs);
  const names = columns.map((c) => c.name);
  expect(names).not.toContain("items.price");
  expect(names).not.toContain("customer.id.$oid");
  const group = names.indexOf("customer.id");
  const label = suggestedLabel(columns, group);
  expect(label).toBe(names.indexOf("customer.name"));
  const chart = buildChart(data, columns, {
    group,
    label,
    metric: names.indexOf("sales.amount"),
    ascending: false,
  });
  expect(chart.bars.map((b) => b.caption)).toEqual(["Kim", "Kim"]);
  expect(new Set(chart.bars.map((b) => b.suffix)).size).toBe(2);
  expect(chart.toGrid().rows).toEqual([
    [id(2), "Kim", 50],
    [id(1), "Kim", "40.3"],
  ]);
  expect(data.columns.map((c) => c.name)).toEqual([
    "customer",
    "items",
    "sales",
  ]);
});

test("conflicting labels fall back to the key and literal dotted keys remain distinct", () => {
  const docs = [
    { a: { id: 4, name: "A" }, "a.name": "first" },
    { a: { id: 4, name: "B" }, "a.name": "second" },
  ];
  const data = mongo(docs);
  const cols = chartColumns(data, docs);
  expect(cols.map((c) => c.name)).toEqual(["a", "a.name", "a.id"]);
  const combined = buildChart(data, cols, {
    group: 2,
    metric: -1,
    label: 1,
    ascending: false,
  });
  expect(combined.bars[0].caption).toBe("4");
  expect(combined.toGrid().rows).toEqual([[4, undefined, 2]]);
  expect(
    buildChart(data, cols, { group: 1, metric: -1, ascending: false }).count,
  ).toBe(2);
});

test("only the rows used for the sum belong to the drill-down, including exact zeros", () => {
  const data = {
    columns: [
      { name: "type", kind: "varchar" },
      { name: "amount", kind: "decimal" },
    ],
    rows: [
      ["A", "4.125"],
      ["B", "1.5"],
      ["A", null],
      ["A", "0"],
      ["A", "-0.125"],
    ],
  };
  const chart = buildChart(data, data.columns, {
    group: 0,
    metric: 1,
    ascending: false,
  });
  expect(chart.bars.map(({ indices, total }) => [indices, total])).toEqual([
    [[0, 3, 4], "4"],
    [[1], "1.5"],
  ]);
  const counts = buildChart(data, data.columns, {
    group: 0,
    metric: -1,
    ascending: true,
  });
  expect(counts.bars.at(-1)?.indices).toEqual([0, 2, 3, 4]);
});

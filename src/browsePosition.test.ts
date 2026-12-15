import { describe, it, expect } from "vitest";
import {
  adjacentPage,
  rememberCells,
  restoreCells,
  pageIdentity,
  listPosition,
  resizeListSelection,
} from "./browsePosition";
import type { GridData } from "./core";
const data: GridData = {
  columns: [
    { name: "a", primary: true, kind: "int" },
    { name: "b", primary: true, kind: "int" },
    { name: "score", kind: "int" },
  ],
  rows: [
    [1, 2, 3],
    [1, 3, 4],
    [2, 3, 7],
  ],
};
describe("page traversal", () => {
  it("does not accumulate pages after direct offset jumps", () => {
    const page = [{ offset: 120000, cursor: "" }];
    const batch = { count: 37, cursor: "", more: false };
    expect(adjacentPage(page, true, 100, batch, false)).toBeUndefined();
    expect(adjacentPage(page, false, 100, batch, false)).toEqual([
      { offset: 119900, cursor: "" },
    ]);
  });
  it("uses the cursor even when SCAN visits an empty batch", () => {
    const page = [{ offset: 0, cursor: "" }];
    const batch = { count: 0, cursor: "107", more: true };
    const next = adjacentPage(page, true, 25, batch, true)!;
    expect(next.at(-1)).toEqual({ offset: 0, cursor: "107" });
    expect(adjacentPage(next, false, 25, batch, true)).toEqual(page);
    expect(adjacentPage(page, false, 25, batch, true)).toBeUndefined();
  });
});
describe("Redis list position checks", () => {
  it("retains global indices at the edges of a repeated run on a later page", () => {
    const rows = [
      [27, "a"],
      [28, "b"],
      [29, "pending"],
      [30, "pending"],
      [31, "pending"],
      [32, "c"],
    ];
    expect(listPosition(33, rows, 3)).toEqual({
      size: 33,
      nearby: [
        [29, "pending"],
        [28, "b"],
        [31, "pending"],
        [32, "c"],
      ],
    });
    expect(listPosition(31, rows.slice(0, 4), 3)).toEqual({
      size: 31,
      nearby: [
        [29, "pending"],
        [28, "b"],
      ],
    });
    expect(listPosition(33, rows, 1, "digest")).toEqual({
      size: 33,
      digest: "digest",
    });
    const repeated = [
      [28, "ready"],
      [29, "done"],
      [30, "done"],
      [31, "pending"],
      [32, "pending"],
    ];
    expect(listPosition(33, repeated, 4).nearby).toEqual([
      [31, "pending"],
      [30, "done"],
    ]);
  });
  it("skips unrelated binary or large values and bounds entirely repeated pages", () => {
    expect(
      listPosition(
        5,
        [
          [0, {}],
          [1, "x"],
          [2, "x"],
          [3, "x"],
          [4, "가".repeat(1400)],
        ],
        2,
      ).nearby,
    ).toEqual([
      [1, "x"],
      [3, "x"],
    ]);
    expect(
      listPosition(
        3,
        [
          [0, ""],
          [1, ""],
          [2, ""],
        ],
        1,
      ).nearby,
    ).toEqual([
      [0, ""],
      [2, ""],
    ]);
  });
});
describe("Restore only the same records on refresh", () => {
  it("locates a moved composite key with a changed value, not its old row index", () => {
    const saved = rememberCells(data, { row: 1, col: 2 });
    expect(
      restoreCells(saved, {
        ...data,
        rows: [
          [1, 3, 10],
          [2, 3, 7],
        ],
      }),
    ).toEqual({ row: 0, col: 2, reveal: true });
    for (const rows of [
      [[2, 3, 4]],
      [
        [1, 3, 4],
        [1, 3, 4],
      ],
      [],
    ])
      expect(restoreCells(saved, { ...data, rows })).toBeUndefined();
    expect(
      restoreCells(saved, { ...data, columns: data.columns.slice(0, 2) }),
    ).toBeUndefined();
  });
  it("restores reverse ranges only if every row and column is still contiguous", () => {
    const sel = { row: 0, col: 2, anchor: { row: 2, col: 1 } };
    const saved = rememberCells(data, sel);
    expect(restoreCells(saved, data)).toEqual(sel);
    expect(
      restoreCells(saved, {
        ...data,
        rows: [data.rows[0], [0, 3, 5], data.rows[2]],
      }),
    ).toBeUndefined();
    expect(
      restoreCells(saved, {
        ...data,
        columns: [
          ...data.columns.slice(0, 2),
          { kind: "", name: "new" },
          data.columns[2],
        ],
      }),
    ).toBeUndefined();
  });
  it("follows a MongoDB _id with a reordered field and a Redis member, never a list position", () => {
    const doc = {
      columns: [
        { name: "_id", kind: "id", primary: true },
        { name: "name", kind: "string" },
      ],
      rows: [[{ $oid: "123" }, "a"]],
    };
    const saved = rememberCells(doc, { row: 0, col: 1 });
    expect(
      restoreCells(saved, {
        columns: doc.columns.slice().reverse(),
        rows: [["b", { $oid: "123" }]],
      }),
    ).toMatchObject({ row: 0, col: 0 });
    const scores = {
      columns: data.columns.slice(1),
      rows: [
        ["A", 10],
        ["B", 11],
      ],
    };
    const pos = { row: 1, col: 1 };
    expect(
      restoreCells(
        rememberCells(scores, pos, "zset"),
        { ...scores, rows: [["B", 15]] },
        "zset",
      ),
    ).toMatchObject({ row: 0, col: 1 });
    expect(rememberCells(scores, pos, "list")).toBeUndefined();
  });
  it("distinguishes a new page, order and predicate", () => {
    const same = {
      action: "browse" as const,
      offset: 0,
      limit: 100,
      filter: "",
      sort: "",
    };
    for (const change of [
      { offset: 100 },
      { limit: 25 },
      { sort: "id" },
      { filter: "id=2" },
      { cursor: "3" },
    ])
      expect(pageIdentity({ ...same, ...change })).not.toBe(pageIdentity(same));
  });
});

it("retains one explicit column on a one-row page but never upgrades cell focus", () => {
  const one = { ...data, rows: data.rows.slice(0, 1) };
  const cell = { row: 0, col: 2 };
  const range = { ...cell, anchor: cell };
  expect(restoreCells(rememberCells(one, range), one)).toEqual(range);
  expect(restoreCells(rememberCells(one, cell), one)).toEqual(cell);
});

it("continues list navigation only when the overlapping entries and size agree", () => {
  const list = {
    documents: [{ size: 4 }],
    rows: [
      [0, "a"],
      [1, "b"],
      [2, "b"],
      [3, "c"],
    ],
  };
  const end = { ...list, rows: list.rows.slice(2) };
  const sel = { row: 0, col: 1 };
  expect(resizeListSelection(end, list, sel)).toMatchObject({
    row: 2,
    col: 1,
    reveal: true,
  });
  expect(
    resizeListSelection(end, { ...list, documents: [{ size: 5 }] }, sel),
  ).toBeUndefined();
  expect(
    resizeListSelection(
      end,
      { ...list, documents: [{ size: 4, digest: "changed" }] },
      sel,
    ),
  ).toBeUndefined();
  expect(
    resizeListSelection(
      end,
      { ...list, rows: [...list.rows.slice(0, 3), [3, "d"]] },
      sel,
    ),
  ).toBeUndefined();
  expect(
    resizeListSelection(list, end, { ...sel, row: 3, anchor: sel }),
  ).toBeUndefined();
});

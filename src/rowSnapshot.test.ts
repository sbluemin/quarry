import { describe, expect, it } from "vitest";
import { asGrid, type GridData } from "./core";
import { captureRow, changedPart, compareRows, rawValue } from "./rowSnapshot";

function snapshot(data: GridData, row = 0) {
  return captureRow(
    {
      tab: "orders",
      connection: "SQL",
      database: "demo",
      title: "orders",
      number: row + 1,
      engine: "postgresql",
      column: "id",
    },
    data,
    row,
  );
}
describe("row comparison", () => {
  it("pairs exact result names independently of column order and retains SQL duplicates", () => {
    const sql = asGrid(
      {
        columns: ["id", "id", "id_2", "Name", "__proto__"].map((name) => ({
          name,
          kind: "varchar",
        })),
        rows: [["a", "b", "c", "d", "e"]],
        documents: [],
      },
      false,
    );
    const reversed = {
      columns: sql.columns.slice().reverse(),
      rows: [sql.rows[0].slice().reverse()],
    };
    const fields = compareRows(snapshot(sql), snapshot(reversed));
    expect(fields.map((f) => f.name)).toEqual([
      "id",
      "id_2",
      "id_2_2",
      "Name",
      "__proto__",
    ]);
    expect(fields.every((f) => f.state === "same")).toBe(true);
  });
  it("compares exact decimal spellings and disambiguates text, blanks, missing fields and NULL", () => {
    const a = snapshot({
      columns: ["id", "amount", "empty", "nullable", "gap", "old"].map(
        (name, i) => ({ name, kind: i === 1 ? "decimal" : "varchar" }),
      ),
      rows: [["12", "9007199254740992.4300", "", null, "z ", null]],
    });
    const b = snapshot(
      asGrid(
        {
          columns: [],
          rows: [],
          documents: [
            {
              id: 12,
              amount: "9007199254740992.4301",
              empty: "빈 문자열",
              nullable: "NULL",
              gap: "z",
              new: "next",
            },
            { old: "absent" },
          ],
        },
        true,
      ),
    );
    const fields = compareRows(a, b);
    expect(fields.map((f) => [f.a, f.b, f.state])).toEqual([
      ['"12"', "12", "different"],
      ["9007199254740992.4300", "9007199254740992.4301", "different"],
      ["빈 문자열", '"빈 문자열"', "different"],
      ["NULL", '"NULL"', "different"],
      ['"z "', "z", "different"],
      ["NULL", "필드 없음", "single"],
      ["필드 없음", "next", "single"],
    ]);
    expect(rawValue(fields[2].left!)).toBe("");
    expect(rawValue(fields[4].left!)).toBe("z ");
    expect(rawValue(fields[3].right!)).toBe("NULL");
  });
  it("compares SQL numbers regardless of transport, never flattens an extended BSON value to plain text", () => {
    const cols = [
      { name: "price", kind: "decimal(8,2)" },
      { name: "zero", kind: "integer" },
      { name: "value", kind: "varchar" },
    ];
    const data = {
      columns: cols,
      rows: [
        ["123.00", "0", "14"],
        [123, 0, { $numberLong: "14" }],
      ],
    };
    expect(
      compareRows(snapshot(data), snapshot(data, 1)).map((x) => x.state),
    ).toEqual(["different", "same", "different"]);
  });
  it("does not highlight half a surrogate or a combining mark", () => {
    expect(changedPart("시작👨‍💻끝", "시작👩‍💻끝")).toEqual({
      prefix: 2,
      suffix: 1,
    });
    expect(changedPart("áz", "àz")).toEqual({ prefix: 0, suffix: 1 });
    expect(changedPart("1.0001", "1.0002")).toEqual({ prefix: 5, suffix: 0 });
  });
});

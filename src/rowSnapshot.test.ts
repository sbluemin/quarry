import { describe, expect, it } from "vitest";
import { literalSearch } from "./jsonSearch";
import { asGrid, type GridData } from "./core";
import {
  captureRow,
  changedPart,
  compareRows,
  comparisonAnchor,
  comparisonJson,
  comparisonPreview,
  rawValue,
  visibleFields,
} from "./rowSnapshot";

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
  it("locates a changed quantity and keeps dotted keys and extended BSON atomic", () => {
    const doc = (quantity: number) => ({
      items: [{ quantity }],
      "items[0].quantity": quantity + 1,
      cost: { $numberDecimal: quantity + ".0000" },
      buyer: { city: "서울", ...(quantity === 2 ? {} : { name: null }) },
    });
    const data = asGrid(
      { columns: [], rows: [], documents: [doc(2), doc(5)] },
      true,
    );
    const fields = compareRows(snapshot(data), snapshot(data, 1));
    const changes = visibleFields(fields, "different");
    expect(changes.map((f) => f.name)).toEqual([
      "items[0].quantity",
      '["items[0].quantity"]',
      "cost",
      "buyer.name",
    ]);
    expect(changes[0].right?.value).toBe(5);
    expect(changes[2].left?.value).toEqual({ $numberDecimal: "2.0000" });
    expect([changes[3].left, changes[3].right?.value]).toEqual([
      undefined,
      null,
    ]);
    expect(visibleFields(fields, "all")[0].left?.value).toEqual(doc(2).items);
    expect(
      visibleFields(fields, "all", literalSearch("서울")).map((f) => f.name),
    ).toEqual(["buyer"]);
  });
  it("keeps a changed length and a large diff whole instead of suggesting an incomplete set of paths", () => {
    const data = asGrid(
      {
        columns: [],
        rows: [],
        documents: [
          { items: [1], prices: Array(201).fill(1) },
          { items: [2, 1], prices: Array(201).fill(2) },
        ],
      },
      true,
    );
    const fields = compareRows(snapshot(data), snapshot(data, 1));
    expect(fields.every((f) => !f.paths && f.state === "different")).toBe(true);
    expect(fields[1].right?.value).toEqual(Array(201).fill(2));
  });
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
      "id_3",
      "id_2",
      "Name",
      "__proto__",
    ]);
    expect(fields.every((f) => f.state === "same")).toBe(true);
  });
  it("does not match a generated suffix to a real alias in either result", () => {
    const sql = (names: string[], values: number[]) =>
      snapshot(
        asGrid(
          {
            columns: names.map((name) => ({ name, kind: "integer" })),
            rows: [values],
            documents: [],
          },
          false,
        ),
      );
    const a = sql(["id", "id", "id_2"], [231, 105, 21]);
    const b = sql(["id", "id_2"], [231, 21]);
    const c = sql(["id", "id"], [231, 105]);
    for (const [from, to] of [
      [a, b],
      [c, b],
      [b, c],
      [a, c],
      [c, a],
    ]) {
      const fields = compareRows(from, to);
      expect(visibleFields(fields, "different")).toEqual([]);
      const id = fields.find((f) => f.name === "id_2")!;
      const shipping = fields.find((f) => f.name === "id_3")!;
      expect(id.left?.value ?? id.right?.value).toBe(21);
      expect(shipping.left?.value ?? shipping.right?.value).toBe(105);
    }
    const selectedDelivery = { ...c, column: "id_2" };
    const selectedCustomer = { ...b, column: "id_2" };
    const joined = compareRows(selectedDelivery, selectedCustomer);
    expect(comparisonAnchor(selectedDelivery, joined, "left")).toEqual({
      name: "id_3",
      text: "105",
    });
    expect(comparisonAnchor(selectedCustomer, joined, "right")).toEqual({
      name: "id_2",
      text: "21",
    });
    const reversed = compareRows(selectedCustomer, selectedDelivery);
    expect(comparisonAnchor(selectedDelivery, reversed, "right")).toEqual({
      name: "id_3",
      text: "105",
    });
    const literal = sql(
      ["order.total", "line[1]", "fee", "fee "],
      [1, 2, 3, 4],
    );
    expect(
      visibleFields(compareRows(literal, literal), "all").map((f) => f.name),
    ).toEqual([...literal.fields.keys()]);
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
    const selected = JSON.parse(comparisonJson(fields.slice(1)));
    expect(selected).toEqual([
      {
        field: "amount",
        baseline: "9007199254740992.4300",
        current: "9007199254740992.4301",
      },
      { field: "empty", baseline: "", current: "빈 문자열" },
      { field: "nullable", baseline: null, current: "NULL" },
      { field: "gap", baseline: "z ", current: "z" },
      { field: "old", baseline: null },
      { field: "new", current: "next" },
    ]);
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
    ).toEqual(["format", "same", "different"]);
  });
  it("separates representation from monetary differences without coercing text or rounding", () => {
    const columns = ["gross", "fee", "exact", "text", "zero", "wide"].map(
      (name) => ({ name, kind: name === "text" ? "varchar" : "numeric" }),
    );
    const wide = "1".repeat(500);
    const data = {
      columns,
      rows: [
        [
          "1180.00",
          "0.0400",
          "9007199254740993.0400",
          "1180.00",
          "-0.0",
          wide + ".10",
        ],
        [
          "1180.0000",
          "0.0401",
          "9007199254740993.0401",
          "1180.0000",
          0,
          wide + ".1000",
        ],
      ],
    };
    const fields = compareRows(snapshot(data), snapshot(data, 1));
    expect(visibleFields(fields, "different").map((f) => f.name)).toEqual([
      "fee",
      "exact",
      "text",
    ]);
    const formatting = visibleFields(fields, "format");
    expect(formatting.map((f) => f.name)).toEqual(["gross", "zero", "wide"]);
    expect(JSON.parse(comparisonJson(formatting))[0]).toEqual({
      field: "gross",
      baseline: "1180.00",
      current: "1180.0000",
    });
    expect(
      comparisonPreview(
        "refunded",
        { prefix: 0, suffix: 1 },
        literalSearch("paid"),
      ),
    ).toMatchObject({
      before: "",
      mark: "",
      after: "refunded",
      hit: undefined,
    });
  });
  it("previews very long values around the first change and keeps the full copy intact", () => {
    const head = "접수 ".repeat(40000),
      tail = " 정상".repeat(40000);
    const a = head + "A186" + tail;
    const b = head + "B287" + tail;
    const change = changedPart(a, b);
    expect(change).toEqual({ prefix: head.length, suffix: tail.length });
    const current = comparisonPreview(b, change);
    expect(current.mark).toBe("B287");
    expect(current.before.startsWith("…") && current.after.endsWith("…")).toBe(
      true,
    );
    expect(current.before.length + current.after.length).toBeLessThan(150);
    const end = comparisonPreview(
      a + "접수끝",
      change,
      literalSearch("접수끝"),
    );
    expect(end.mark).toBe("접수끝");
    expect(end.after).toBe("");
    expect(
      comparisonPreview("İ😀[OK]", undefined, literalSearch("[ok]")).mark,
    ).toBe("[OK]");
    expect(
      comparisonPreview("접수".repeat(71) + "👩‍💻".repeat(2), undefined).after,
    ).toBe("접수".repeat(71) + "👩‍💻…");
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

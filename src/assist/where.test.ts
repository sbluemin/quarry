import { describe, it, expect } from "vitest";
import { CompletionContext } from "@codemirror/autocomplete";
import { sqlDialect } from "./sql";
import { EditorState, type TransactionSpec } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { whereAssist } from "./where";

const columns = [
  { name: "id", kind: "int", primary: true },
  { name: "order_id", kind: "int" },
  { name: "quantity", kind: "int" },
  { name: "order", kind: "text" },
  { name: "배송 주소", kind: "text" },
];

describe.each(["mysql", "mariadb", "sqlserver", "postgresql"] as const)(
  "%s WHERE assist",
  (engine) => {
    const dialect = sqlDialect(engine);
    const quote = (text: string) =>
      engine === "sqlserver"
        ? "[" + text + "]"
        : engine === "postgresql"
          ? '"' + text + '"'
          : "`" + text + "`";
    const assist = whereAssist(engine, columns);
    async function complete(marked: string, explicit = false) {
      const pos = marked.indexOf("|");
      const state = EditorState.create({
        doc: marked.replace("|", ""),
        selection: { anchor: pos },
        extensions: [dialect.language],
      });
      const result = await assist(new CompletionContext(state, pos, explicit));
      const options = result?.options ?? [];
      function insert(label: string) {
        const option = options.find((o) => o.label === label);
        if (!result || !option) throw new Error("Missing completion " + label);
        const { from, to = pos } = result;
        if (typeof option.apply === "function") {
          let text = "";
          const dispatch = (spec: TransactionSpec) => {
            text = state.update(spec).state.doc.toString();
          };
          option.apply({ state, dispatch } as EditorView, option, from, to);
          return text;
        }
        return state
          .update({ changes: { from, to, insert: option.apply ?? label } })
          .state.doc.toString();
      }
      return { options, insert, labels: options.map((o) => o.label) };
    }

    it("suggests ILIKE in PostgreSQL filters", async () => {
      const list = await complete("order_id I|", true);
      expect(list.labels.includes("ILIKE")).toBe(engine === "postgresql");
    });

    it("scopes suggestions to the grid and replaces a whole, possibly quoted name", async () => {
      const list = await complete("|", true);
      expect(list.labels).toEqual(columns.map((c) => c.name));
      expect(list.options[0].detail).toBe("int · PK");
      expect(list.insert("order")).toBe(quote("order"));
      const quoted = quote("배송|");
      expect((await complete(quoted)).insert("배송 주소")).toBe(
        quote("배송 주소"),
      );
      const middle = quote("배송| 주소");
      expect((await complete(middle)).insert("배송 주소")).toBe(
        middle.replace("|", ""),
      );
      expect(
        (await complete("id > 0 AND (ord|er = 1)")).insert("order_id"),
      ).toBe("id > 0 AND (order_id = 1)");
      expect((await complete("quantity < or|")).insert("order_id")).toBe(
        "quantity < order_id",
      );
    });

    it("offers scalar functions for the active dialect and columns in arguments", async () => {
      const functions = await complete("quantity > l|");
      expect(functions.labels).toContain(
        engine === "sqlserver" ? "LEN" : "LENGTH",
      );
      expect(functions.labels).not.toContain(
        engine === "sqlserver" ? "LENGTH" : "LEN",
      );
      expect(functions.labels).not.toContain("COUNT");
      expect((await complete("LOWER(ord|)")).insert("order_id")).toBe(
        "LOWER(order_id)",
      );
      expect((await complete("lo|(order_id)")).insert("LOWER")).toBe(
        "LOWER(order_id)",
      );
    });

    it("continues IS NOT across a space, a partial word or no space", async () => {
      for (const input of ["id is not|", "id is not |", "id is not nu|"]) {
        const list = await complete(input);
        expect(list.labels).toEqual(["NULL"]);
        expect(list.insert("NULL")).toBe("id is not NULL");
      }
      expect((await complete("id IS|")).insert("NOT NULL")).toBe(
        "id IS NOT NULL",
      );
      expect(
        (await complete("id = 1 OR (order_id Is nOt|")).insert("NULL"),
      ).toBe("id = 1 OR (order_id Is nOt NULL");
    });

    it("offers just the relevant comparison or conjunction", async () => {
      expect((await complete("id |")).labels).toEqual(
        expect.arrayContaining([
          "=",
          "IN",
          "IS NULL",
          "IS NOT NULL",
          "BETWEEN",
        ]),
      );
      expect((await complete("id NOT |")).labels).toContain("IN");
      expect((await complete("quantity BETWEEN 1 |")).labels).toEqual(["AND"]);
      for (const input of [
        "quantity BETWEEN 1 AND 3 a|",
        "id in (1,2) a|",
        "id is not null o|",
        "id = 1 a|",
        "quantity LIKE '2%' a|",
      ])
        expect((await complete(input)).labels, input).toEqual(["AND", "OR"]);
      expect((await complete("id = 1 AND |")).labels).toContain("quantity");
    });

    it("leaves Enter available for complete conditions and ignores strings or comments", async () => {
      for (const input of [
        "id = 1|",
        "id = 1 |",
        "id is not null|",
        "id IN (2,3)|",
        "quantity = id|",
        "id like '2%'|",
      ])
        expect((await complete(input)).labels, input).toEqual([]);
      for (const input of [
        "id = 'ord|'",
        "id = 1 /* ord| */",
        "id = 1 -- ord|",
      ])
        expect((await complete(input, true)).labels, input).toEqual([]);
    });
  },
);

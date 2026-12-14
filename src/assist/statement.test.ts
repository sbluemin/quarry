import { test, expect } from "vitest";
import { MariaSQL, MSSQL, MySQL, sql } from "@codemirror/lang-sql";
import { EditorState } from "@codemirror/state";
import { statementAtCursor, statementRange } from "./statement";

for (const [name, dialect] of Object.entries({ MySQL, MariaSQL, MSSQL })) {
  test(
    name +
      " only runs the statement under the cursor, with its exact source location",
    () => {
      const first = "SELECT ';' AS t; -- 인용 부호";
      const sql2 = "SELECT COUNT(*)\nFROM orders;";
      const doc = first + "\n\n-- 주문\n" + sql2 + "\n";
      const at = (anchor: number, head = anchor) =>
        statementAtCursor(
          EditorState.create({
            doc,
            selection: { anchor, head },
            extensions: [sql({ dialect })],
          }),
        );
      expect(at(5)).toEqual({ query: "SELECT ';' AS t;", from: 0, lines: "1" });
      expect(at(first.length + 1)).toBeUndefined();
      expect(at(doc.indexOf("주문"))).toBeUndefined();
      expect(at(5, doc.indexOf("orders"))).toBeUndefined();
      expect(at(doc.length)).toBeUndefined();
      expect(at(doc.indexOf("orders"))).toEqual({
        query: sql2,
        from: doc.indexOf(sql2),
        lines: "4–5",
      });
    },
  );
  test(
    name +
      " statement selection handles boundaries, comments and trailing separators",
    () => {
      const pick = (raw: string) => {
        const state = EditorState.create({
          doc: raw.replace("|", ""),
          selection: { anchor: raw.indexOf("|") },
          extensions: [sql({ dialect })],
        });
        const span = statementRange(state);
        return span && state.sliceDoc(span.anchor, span.head);
      };
      const a = "SELECT 'a;b';",
        b = "SELECT 2;";
      expect(pick(a + "\n" + b + "\n\n |")).toBe(b);
      expect(pick(a + "  -- 내역|\n" + b)).toBe(a);
      expect(pick(a + "\n-- 자|세히\n" + b)).toBe(b);
      expect(pick(a + "\n\n|  \n" + b)).toBe(b);
      expect(pick(a + "|" + b)).toBe(b);
      expect(pick(a + "| " + b)).toBe(a);
      expect(pick(a + " /* inli|ne ; */\n" + b)).toBe(a);
      expect(pick(" | /* lead */ " + a)).toBe(a);
      expect(pick(a + "  ; ; -- end \n|")).toBe(a);
      expect(pick("SELECT 'a;|b'; " + b)).toBe(a);
      expect(pick("SELECT 1;\nSELECT |2 /* ; */; -- ok")).toBe(
        "SELECT 2 /* ; */;",
      );
      expect(pick("  ; -- only comment\n | /* ; */")).toBeUndefined();
    },
  );
}

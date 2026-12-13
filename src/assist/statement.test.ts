import { test, expect } from "vitest";
import { MariaSQL, MSSQL, MySQL, sql } from "@codemirror/lang-sql";
import { EditorState } from "@codemirror/state";
import { statementRange } from "./statement";

for (const [name, dialect] of Object.entries({ MySQL, MariaSQL, MSSQL })) {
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

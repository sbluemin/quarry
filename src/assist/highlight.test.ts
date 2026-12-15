import { expect, it } from "vitest";
import { json } from "@codemirror/lang-json";
import { MariaSQL, MSSQL, MySQL } from "@codemirror/lang-sql";
import { highlightingFor, syntaxTree } from "@codemirror/language";
import { EditorState, type Extension } from "@codemirror/state";
import { getStyleTags } from "@lezer/highlight";
import { redis, type Engine } from "../core";
import { sqlDialect } from "./sql";
import { contextualMarks, queryHighlight, redisLanguage } from "./highlight";

function tokens(engine: Engine, language: Extension, doc: string) {
  const state = EditorState.create({
    doc,
    extensions: [language, queryHighlight(engine)],
  });
  const result: Record<string, string> = {};
  syntaxTree(state).iterate({
    enter(n) {
      const style = highlightingFor(state, getStyleTags(n)?.tags ?? []);
      if (style) result[doc.slice(n.from, n.to)] = style;
    },
  });
  if (!redis(engine)) {
    const range = { from: 0, to: doc.length };
    contextualMarks(state, [range]).between(0, doc.length, (from, to, mark) => {
      result[doc.slice(from, to)] = mark.spec.class;
    });
  }
  return result;
}

it.each([
  ["mysql", MySQL, "`db`.`orders`", "`orders`", "`status`"],
  ["mariadb", MariaSQL, "orders", "orders", "status"],
  ["postgresql", sqlDialect("postgresql"), "public.orders", "orders", "id"],
  ["sqlserver", MSSQL, "[dbo].[orders]", "[orders]", "[status]"],
] as const)(
  "colors identifiers and calls in %s, leaving comments and strings intact",
  (engine, dialect, from, table, field) => {
    const doc = `SELECT o.${field}, COUNT(*) AS n FROM /* from */ ${from} o WHERE (o.id > 15 AND o.name = 'SUM(id) FROM t'); -- WHERE`;
    expect(tokens(engine, dialect.extension, doc)).toMatchObject({
      SELECT: "query-keyword",
      COUNT: "query-function",
      o: "query-alias",
      [table]: "query-table",
      [field]: "query-name",
      n: "query-alias",
      "'SUM(id) FROM t'": "query-string",
      "/* from */": "query-comment",
      "-- WHERE": "query-comment",
      WHERE: "query-keyword",
      ">": "query-operator",
      15: "query-number",
    });
  },
);

it("distinguishes MongoDB keys, operators and string values", () => {
  const doc =
    '{"find":"orders","filter":{"status":"$limit","amount":{"$gt":0}}}';
  expect(tokens("mongodb", json(), doc)).toMatchObject({
    '"find"': "query-keyword",
    '"filter"': "query-option",
    '"status"': "query-name",
    '"$limit"': "query-string",
    '"$gt"': "query-operator",
    0: "query-number",
  });
});

it("colors Redis keys, quoted text and contextual options, restarting per line", () => {
  const doc = '  HSCAN "cart 1" 0 MATCH "a *" COUNT 12\nSET EX "hello" NX';
  expect(tokens("redisCluster", redisLanguage, doc)).toMatchObject({
    HSCAN: "query-keyword",
    '"cart 1"': "query-key",
    COUNT: "query-option",
    '"a *"': "query-string",
    12: "query-number",
    SET: "query-keyword",
    EX: "query-key",
    NX: "query-option",
  });
});

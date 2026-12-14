import { expect, test } from "vitest";
import { jsonEntries, jsonMatches, singleRecord } from "./jsonSearch";

test("a document copy only removes the surrounding array indentation", () => {
  const docs = [
    { a: "foo\n  {", b: [{ a: 2 }, { a: 3 }], s: '"한글"' },
    { a: "$." },
  ];
  const entries = jsonEntries(JSON.stringify(docs, null, 2));
  expect(entries.map(singleRecord)).toEqual(
    docs.map((d) => JSON.stringify(d, null, 2)),
  );
  expect(jsonEntries("[]")).toEqual([]);
  expect(singleRecord('  {\n    "big": 9007199254740993\n  }')).toContain(
    "9007199254740993",
  );
});
test("JSON matches navigate repeated literal terms, keep source offsets and do not parse patterns", () => {
  const rows = ["İ [A.*] [a.*]", "한글[a.*]", "가\nA"];
  const hits = jsonMatches(rows, "[a.*]", false)!;
  expect(hits.count).toBe(3);
  expect([2, 1, 0].map((i) => hits.at(i))).toEqual([
    { row: 1, col: 0, match: { start: 2, end: 7 } },
    { row: 0, col: 0, match: { start: 8, end: 13 } },
    { row: 0, col: 0, match: { start: 2, end: 7 } },
  ]);
  expect(jsonMatches(rows, "[A.*]", true)?.count).toBe(1);
  expect(jsonMatches(rows, "\\", true)?.count).toBe(0);
  expect(hits.at(-1)).toBeUndefined();
  expect(hits.at(3)).toBeUndefined();
});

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

test("pasted fields match in full across Unicode boundaries and keep original offsets", () => {
  const prefix = "가".repeat(2047) + "📦";
  const needle = prefix + "[A.*] ".repeat(9000) + "끝";
  const partial = needle.slice(0, -1) + "X";
  const before = "İ😀" + partial;
  const text = before + needle.toLowerCase() + needle;
  const hits = jsonMatches([partial, text], needle, false)!;
  expect(hits.count).toBe(2);
  expect(hits.at(0)).toEqual({
    row: 1,
    col: 0,
    match: { start: before.length, end: before.length + needle.length },
  });
  expect(hits.at(1)?.match.end).toBe(text.length);
  expect(jsonMatches([text], needle, true)?.at(0)?.match.start).toBe(
    before.length + needle.length,
  );
});

test("a later overlapping start can match, but separated parts cannot", () => {
  const prefix = "a".repeat(4096);
  const needle = prefix + "끝";
  const hits = jsonMatches([prefix + "X끝", "😀a" + needle], needle, false)!;
  expect(hits.count).toBe(1);
  expect(hits.at(0)).toEqual({
    row: 1,
    col: 0,
    match: { start: 3, end: 3 + needle.length },
  });
});

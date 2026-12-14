import { expect, it } from "vitest";
import {
  documentPosition,
  DocumentIssue,
  parseDocument,
} from "./documentInput";

it("reports the second key even when escaped or nested inside an array", () => {
  const source = '{"예약":[{"qty":1,\n "q\\u0074y": 3}]}';
  expect.assertions(3);
  try {
    parseDocument(source);
  } catch (error) {
    expect(error).toBeInstanceOf(DocumentIssue);
    const { message, range } = error as DocumentIssue;
    expect(message).toContain('2행 · 같은 객체에 "qty"');
    expect(source.slice(range.anchor, range.head)).toBe('"q\\u0074y"');
  }
});
it("keeps adjacent objects distinct and rejects unsafe integers and malformed JSON", () => {
  const doc = {
    items: [{ qty: 2 }, { qty: 1 }],
    value: { $numberLong: "9007199254740993" },
  };
  expect(parseDocument(JSON.stringify(doc))).toEqual(doc);
  expect(() => parseDocument('{"x":9007199254740993}')).toThrow("$numberLong");
  expect(() => parseDocument('{"x":3,}')).toThrow("쉼표");
  expect(() => parseDocument('{"x": ')).toThrow("문법");
  expect(() => parseDocument("[1]")).toThrow("객체 하나");
});
it("targets a top-level field rather than an earlier occurrence inside another field", () => {
  const src = '{"order":{"id":"A"},"id":"B"}';
  expect(documentPosition(src, "id")).toEqual({ anchor: src.indexOf('"B"') });
  const range = documentPosition(src, "id", true)!;
  expect(src.slice(range.anchor, range.head)).toBe("B");
  const oid = '{"_id":{"$oid": "507f191e810c19729de860ea"}}';
  const inner = documentPosition(oid, "_id", true)!;
  expect(oid.slice(inner.anchor, inner.head)).toBe("507f191e810c19729de860ea");
  expect(documentPosition(src, "other")).toBeUndefined();
});

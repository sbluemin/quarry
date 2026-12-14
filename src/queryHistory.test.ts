import { expect, test } from "vitest";
import {
  aroundDifference,
  queryDifferences,
  resultLabel,
} from "./queryHistory";
import type { Output } from "./core";

test("a repeated query keeps the context of the distinguishing value", () => {
  const prefix = "SELECT COUNT(*) FROM orders\nWHERE order_no = 'Q-1023";
  const a = prefix + "0'\nLIMIT 1",
    b = prefix + "1'\nLIMIT 1",
    c = prefix + "4'\nLIMIT 1";
  const positions = queryDifferences([a, b, a, c, "select 1", "select 2"]);
  expect(positions.size).toBe(3);
  for (const [i, text] of [a, b, c].entries()) {
    const fragment = aroundDifference(text, positions.get(text)!);
    expect(fragment).toContain("Q-1023" + [0, 1, 4][i]);
    expect(fragment).not.toContain("LIMIT");
  }
  expect(queryDifferences([a, a]).size).toBe(0);
});

test("query differences include suffixes, multiple scripts and Unicode", () => {
  const a = "SELECT * FROM 고객 WHERE 이름='김도연'";
  const b = a + " AND city='서울'";
  const x = "🧭".repeat(25) + "a",
    y = "🧭".repeat(25) + "b";
  const pos = queryDifferences([x, a, b, y]);
  expect(aroundDifference(b, pos.get(b)!)).toContain("서울");
  expect(aroundDifference(y, pos.get(y)!)).toBe("…🧭🧭🧭🧭🧭b");
  expect(pos.get(a)).toBe(a.length);
});

test("show what came back without adding up unrelated SQL result sets", () => {
  const empty = {
    columns: [],
    rows: [],
    documents: [],
    affected: null,
  } as unknown as Output;
  expect(resultLabel({ ...empty, rows: [[1], [2]], more: true })).toBe("2+행");
  expect(resultLabel({ ...empty, affected: 0 })).toBe("변경 0행");
  expect(resultLabel({ ...empty, documents: [{}] })).toBe("1행");
  expect(resultLabel({ ...empty, extraResults: [empty] })).toBe("결과 2개");
});

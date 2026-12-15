import { expect, it } from "vitest";
import { diagnostic, errorRange } from "./query-error";

const maria = "ERROR 1054 (42S22): Unknown column 'total_amount' in 'SELECT'";
const wrapped = "Server error: `" + maria + "': " + maria;
const sqlServer =
  "Token error: 'Invalid column name 'total_amount'.' on server local executing  on line 2 (code: 207, state: 1, class: 16)";
const query = "SELECT channel,\n  SUM(total_amount) AS revenue FROM orders;";

it("summarizes duplicate keys without claiming the index is a column", () => {
  const raw = "ERROR 1062 (23000): Duplicate entry 'A1' for key 'products.sku'";
  expect(diagnostic("Server error: `" + raw + "': " + raw).summary).toBe(
    "이미 사용 중인 키입니다 · products.sku",
  );
  expect(
    diagnostic(
      "Token error: 'Violation of UNIQUE KEY constraint 'IDX_SKU'.' on server local executing  on line 1 (code: 2627)",
    ).summary,
  ).toBe("이미 사용 중인 키입니다 · IDX_SKU");
});

it("uses the explicit key in a MongoDB write error and keeps unknown errors intact", () => {
  const raw =
    'Kind: WriteError { message: "E11000 duplicate key error collection: shop.orders index: _id_ dup key: { _id: 1 }" }';
  expect(diagnostic(raw).summary).toContain("_id 필드를 빼세요");
  expect(diagnostic(raw).duplicateField).toBe("_id");
  expect(
    diagnostic(raw.replace("_id_", "custom").replace("_id:", "code:"))
      .duplicateField,
  ).toBe("code");
  expect(diagnostic("E11000").duplicateField).toBeUndefined();
});

it("identifies schema errors without repeating driver wrappers", () => {
  for (const raw of [wrapped, sqlServer]) {
    const report = diagnostic(raw);
    expect(report.summary).toBe("존재하지 않는 열입니다 · total_amount");
    expect(report.identifier).toBe("total_amount");
  }
  expect(diagnostic(sqlServer).line).toBe(2);
  expect(diagnostic("연결을 확인하세요.").summary).toBe("연결을 확인하세요.");
});

it("locates the failing identifier within the executed selection only", () => {
  const source = query + "\n" + query;
  const failed = { query, source, from: query.length + 1 };
  const anchor = source.lastIndexOf("total_amount");
  expect(errorRange(sqlServer, failed, source)).toEqual({
    anchor,
    head: anchor + "total_amount".length,
  });
  expect(errorRange(wrapped, failed, source + " ")).toBeUndefined();
  expect(
    errorRange("응답 대기를 취소했습니다.", failed, source),
  ).toBeUndefined();
});

it("resolves short fields and filters with generated SQL line numbers", () => {
  const query = "total_amount >= 42";
  const raw = sqlServer.replace("total_amount", "o.total_amount");
  expect(errorRange(raw, { query, source: query }, query)).toEqual({
    anchor: 0,
    head: 12,
  });
});

it("maps byte offsets to code units for Korean and emoji in JSON", () => {
  const source = '{"status":"김민서😀", }';
  const start = source.indexOf("}");
  const column = new TextEncoder().encode(source.slice(0, start)).length + 1;
  const raw =
    "JSON 문법을 확인하세요.: trailing comma at line 1 column " + column;
  expect(diagnostic(raw).summary).toContain("쉼표");
  const comma = source.indexOf(",");
  expect(errorRange(raw, { query: source, source }, source)).toEqual({
    anchor: comma,
    head: comma + 1,
  });
});

it("jumps to the first non-space on a known line when no token is available", () => {
  const raw =
    "ERROR 1064 (42000): You have an error in your SQL syntax near '' at line 2";
  expect(errorRange(raw, { query, source: query }, query)).toEqual({
    anchor: query.indexOf("SUM"),
  });
});

it("skips same-named literal text and partial matches inside SQL tokens", () => {
  const source = "SELECT 's', orders.s FROM orders";
  const raw = "ERROR 1054 (42S22): Unknown column 's' in 'SELECT'";
  const anchor = source.indexOf(".s") + 1;
  expect(errorRange(raw, { query: source, source }, source)).toEqual({
    anchor,
    head: anchor + 1,
  });
});

it.each([
  ["42703", "o.statuz", "statuz"],
  ["42703", 'orders."statuz"', "statuz"],
  ["42703", '"ord" . "Bad.Col"', "Bad.Col"],
  ["42703", 'public.orders."x""y"', 'x""y'],
  ["42P01", "nope.status", "nope"],
  ["42P01", '"not orders".status', "not orders"],
])(
  "selects just the invalid PostgreSQL identifier %s %s",
  (code, column, bad) => {
    const query = "SELECT " + column + " FROM public.orders o;";
    const source = "SELECT 1;\n" + query;
    const raw = "PostgreSQL " + code + " · 오류\nPosition: 8";
    const start = source.indexOf(bad);
    expect(
      errorRange(raw, { source, from: source.indexOf(query), query }, source),
    ).toEqual({ anchor: start, head: start + bad.length });
  },
);

it("targets the PostgreSQL position in Unicode characters inside an executed fragment", () => {
  const sql = "SELECT '📦배송', miss FROM orders";
  const source = "SELECT 1;\n" + sql;
  const failed = { source, from: source.indexOf(sql), query: sql };
  const pg = 'PostgreSQL 42703 · column "miss" does not exist\nPosition: 15';
  const anchor = source.indexOf("miss");
  expect(diagnostic(pg).summary).toContain("miss");
  expect(errorRange(pg, failed, source)).toEqual({ anchor, head: anchor + 4 });
  expect(errorRange(pg, failed, source + ";")).toBeUndefined();
});

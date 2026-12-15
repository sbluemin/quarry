import { expect, it } from "vitest";
import { duplicateInput, invalidInput } from "./sql-input";

it("focuses only an unambiguous duplicate value and matching MySQL or MariaDB index", () => {
  const duplicate =
    "ERROR 1062 (23000): Duplicate entry 'ABC' for key 'products.sku'";
  const match = (error: string, data: Record<string, string>) =>
    duplicateInput(error, "products", data);
  expect(match(duplicate, { sku: "ABC", other: "B" })).toBe("sku");
  expect(match(duplicate.replace("products.", ""), { sku: "ABC" })).toBe("sku");
  expect(match(duplicate, { sku: "B", other: "ABC" })).toBeUndefined();
  expect(match(duplicate, { sku: "ABC", other: "ABC" })).toBeUndefined();
  expect(
    match(duplicate.replace("products.sku", "custom"), { sku: "ABC" }),
  ).toBeUndefined();
});

const issue = (
  kind: string,
  amount: string | null,
  engine: "mysql" | "sqlserver" = "mysql",
) => invalidInput(engine, [{ kind, name: "amount" }], { amount });

it("checks integer limits without rounding bigint or silently truncating text", () => {
  for (const value of [
    "2147483648",
    "-2147483649",
    "123.1",
    "9개",
    "",
    "1,000",
    "3e2",
  ]) {
    expect(issue("int(11)", value)?.name).toBe("amount");
  }
  expect(issue("bigint", "-9223372036854775808")).toBeUndefined();
  expect(issue("bigint", "9223372036854775808")).toBeDefined();
  expect(issue("BIGINT UNSIGNED", "18446744073709551615")).toBeUndefined();
  expect(issue("BIGINT UNSIGNED", "18446744073709551616")).toBeDefined();
  expect(issue("tinyint", "-1", "sqlserver")).toBeDefined();
  expect(issue("tinyint", "255", "sqlserver")).toBeUndefined();
  expect(issue("tinyint", "-1")).toBeUndefined();
  expect(issue("tinyint", "255")).toBeDefined();
});
it("protects DECIMAL and NUMERIC inputs from implicit rounding without converting to double", () => {
  for (const kind of ["decimal(12,2)", "NUMERIC(12, 2)"]) {
    for (const amount of ["24900.567", "-0.004", ".011", "0.0090"]) {
      expect(issue(kind, amount, "sqlserver")?.error).toContain("2자리");
    }
    for (const amount of [
      ".01",
      "+0.00",
      "000000000000001.2300",
      "-9999999999.99",
      "100.",
    ]) {
      expect(issue(kind, amount)).toBeUndefined();
    }
    for (const amount of ["1e-3", "NaN", "", "1,000", "10000000000"]) {
      expect(issue(kind, amount)).toBeDefined();
    }
  }
  expect(issue("decimal(10,2) unsigned", "-1")).toBeDefined();
  expect(
    issue("numeric(38,6)", "12345678901234567890123456789012.123456"),
  ).toBeUndefined();
  expect(
    issue("numeric(38,6)", "12345678901234567890123456789012.1234561"),
  ).toBeDefined();
  expect(issue("decimal(3,3)", ".125")).toBeUndefined();
  expect(issue("decimal(3,3)", "1.0")).toBeDefined();
  expect(issue("decimal(3,0)", "1.2")).toBeDefined();
  expect(issue("decimal(3,0)", "1.00")).toBeUndefined();
});

it("mirrors binary bindings and skips null, unknown and unchanged inputs", () => {
  expect(issue("varbinary(4)", "0xAff1")).toBeUndefined();
  expect(issue("blob", "0x0")).toBeDefined();
  expect(issue("int", null)).toBeUndefined();
  expect(issue("decimal(10,2)", "-3.70")).toBeUndefined();
  expect(
    invalidInput("mysql", [{ name: "__proto__", kind: "int" }], {}),
  ).toBeUndefined();
});

it("checks PostgreSQL decimal scales outside the usual range and bytea", () => {
  const check = (kind: string, amount: string) =>
    invalidInput("postgresql", [{ kind, name: "amount" }], { amount });
  expect(check("numeric(2,-2)", "9999")).toBeTruthy();
  expect(check("numeric(2,-2)", "9900")).toBeUndefined();
  expect(check("numeric(2,4)", "0.0099")).toBeUndefined();
  expect(check("numeric(2,4)", "0.0100")).toBeTruthy();
  expect(check("numeric(10,2)[]", "{1.00,2.00}")).toBeUndefined();
  expect(check("bytea", "0x00ff")).toBeUndefined();
  expect(check("bytea", "0xabf")).toBeTruthy();
  const err =
    'PostgreSQL 23505 · duplicate key value violates unique constraint "products_sku_key"\nKey (sku)=(ABC) already exists.';
  expect(duplicateInput(err, "products", { sku: "ABC" })).toBe("sku");
  expect(duplicateInput(err, "products", { sku: "DEF" })).toBeUndefined();
});

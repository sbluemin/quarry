import { expect, it } from "vitest";
import { invalidInput } from "./sql-input";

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
it("mirrors binary bindings and skips null, unknown and unchanged inputs", () => {
  expect(issue("varbinary(4)", "0xAff1")).toBeUndefined();
  expect(issue("blob", "0x0")).toBeDefined();
  expect(issue("int", null)).toBeUndefined();
  expect(issue("decimal(10,2)", "-3.70")).toBeUndefined();
  expect(
    invalidInput("mysql", [{ name: "__proto__", kind: "int" }], {}),
  ).toBeUndefined();
});

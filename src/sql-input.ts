import type { Column, Doc, Engine } from "./core";

// Only check exact, typed bindings. Leave conversions affected by SQL mode,
// server language or collation to the database.
const widths = new Map([
  ["tinyint", 8],
  ["smallint", 16],
  ["mediumint", 24],
  ["int", 32],
  ["integer", 32],
  ["bigint", 64],
]);

function inputError(engine: Engine, kind: string, value: string) {
  const type = kind.toLowerCase().split(/[ (]/, 1)[0];
  if (/^(?:binary|varbinary|(?:tiny|medium|long)?blob|image)$/.test(type)) {
    if (!/^0x(?:[0-9a-fA-F]{2})*$/.test(value))
      return "0x 뒤에 두 자리씩 16진수로 입력하세요.";
    return;
  }
  const width = widths.get(type);
  if (!width) return;
  const unsigned =
    engine === "sqlserver" ? type === "tinyint" : /\bunsigned\b/i.test(kind);
  if (!/^[+-]?\d+$/.test(value) || (unsigned && value.startsWith("-")))
    return unsigned ? "0 이상의 정수를 입력하세요." : "정수를 입력하세요.";
  const edge = 1n << BigInt(width - (unsigned ? 0 : 1));
  const min = unsigned ? 0n : -edge;
  const digits = value.replace(/^[+-]?0*/, "");
  const n = digits.length > 20 ? edge : BigInt(value);
  if (n < min || n >= edge)
    return `${min} ~ ${edge - 1n} 사이의 정수를 입력하세요.`;
}

export function invalidInput(engine: Engine, columns: Column[], data: Doc) {
  for (const { name, kind } of columns) {
    if (!Object.hasOwn(data, name)) continue;
    const v = data[name];
    if (typeof v !== "string") continue;
    const error = inputError(engine, kind, v);
    if (error) return { name, error: name + " · " + error };
  }
}

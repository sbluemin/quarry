import type { Column, Doc, Engine } from "./core";
import { serverMessage } from "./connection-error";

// A key name can be unrelated to the column it indexes. Only offer a jump
// when both the name and the exact submitted value identify one input.
export function duplicateInput(error: string, table: string, patch: Doc) {
  const pg =
    /^PostgreSQL 23505 · [^\n]+\nKey \(([^(),\n]+)\)=\((.*)\) already exists\.$/s.exec(
      error,
    );
  if (pg && Object.hasOwn(patch, pg[1]) && patch[pg[1]] === pg[2]) return pg[1];
  const duplicate =
    /^ERROR 1062 \(23000\): Duplicate entry '(.*)' for key '([^']+)'$/s.exec(
      serverMessage(error),
    );
  if (!duplicate) return;
  const [, value, key] = duplicate;
  const fields = Object.keys(patch).filter((name) => patch[name] === value);
  if (fields.length !== 1) return;
  const name = fields[0];
  if (key === name || key === table + "." + name) return name;
}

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

// Check the text, never a JS Number. A fixed-point column can silently
// round on assignment, including converting a non-zero price to zero.
function decimalError(kind: string, value: string) {
  const spec = /^(?:decimal|numeric)\s*\(\s*(\d+)\s*,\s*(-?\d+)\s*\)/i.exec(
    kind,
  );
  if (!spec) return;
  const scale = Number(spec[2]);
  const places = Number(spec[1]) - scale;
  const unsigned = /\bunsigned\b/i.test(kind);
  if (
    !/^[+-]?(?:\d+\.?\d*|\.\d+)$/.test(value) ||
    (unsigned && value.startsWith("-"))
  )
    return unsigned
      ? "0 이상의 숫자를 입력하세요."
      : "숫자를 입력하세요. 소수점에는 마침표를 사용하세요.";
  const [whole, fraction = ""] = value.replace(/^[+-]?0*/, "").split(".");
  if (places < 0 && (whole || /[1-9]/.test(fraction.slice(0, -places))))
    return "절댓값이 0." + "0".repeat(-places - 1) + "1보다 작아야 합니다.";
  if (whole.length > Math.max(0, places))
    return places === 0
      ? "절댓값이 1보다 작아야 합니다."
      : "정수 부분은 최대 " + places + "자리입니다.";
  if (scale < 0) {
    if (/[1-9]/.test(whole.slice(scale) + fraction))
      return (
        "끝 " +
        -scale +
        "자리가 0인 정수로 입력하세요. 저장하면 값이 반올림될 수 있습니다."
      );
    return;
  }
  if (fraction.replace(/0+$/, "").length > scale)
    return scale === 0
      ? "소수점 없이 입력하세요."
      : "소수점 아래 " +
          scale +
          "자리까지 입력하세요. 저장하면 값이 반올림될 수 있습니다.";
}

function inputError(engine: Engine, kind: string, value: string) {
  if (engine === "postgresql" && kind.endsWith("[]")) return;
  const type = kind.toLowerCase().split(/[ (]/, 1)[0];
  if (type === "decimal" || type === "numeric")
    return decimalError(kind, value);
  if (
    /^(?:binary|varbinary|(?:tiny|medium|long)?blob|image|bytea)$/.test(type)
  ) {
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

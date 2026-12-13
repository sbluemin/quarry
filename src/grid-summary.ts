import type { GridData } from "./core";

export const numeric = (kind: string) =>
  /^(tinyint|smallint|integer|int|bigint|double|float|decimal|numeric|money|smallmoney|number|real|mediumint|int[248]|int32|int64|decimal128|intn)(?:$|\b)/i.test(
    kind,
  );

type Range = { top: number; bottom: number; left: number; right: number };

// Work with the values the user actually sees. A phone number in a text
// column must stay text, but DECIMAL and BIGINT arrive as strings by design.
function decimal(value: unknown, numericColumn: boolean) {
  if (typeof value === "object" && value !== null && !Array.isArray(value)) {
    const entries = Object.keys(value);
    if (
      entries.length === 1 &&
      /^\$number(Long|Decimal|Double|Int)$/.test(entries[0])
    ) {
      value = (value as Record<string, unknown>)[entries[0]];
      numericColumn = true;
    }
  }
  if (typeof value === "number" && Number.isSafeInteger(value))
    return { units: BigInt(value), scale: 0 };
  if (
    typeof value !== "number" &&
    !(numericColumn && typeof value === "string")
  )
    return;
  const text = String(value);
  // Bound work on malformed Extended JSON and unexpected server metadata.
  if (text.length > 384) return;
  const parts = /^([+-]?)(\d+)(?:\.(\d+))?(?:e([+-]?\d{1,4}))?$/i.exec(text);
  if (!parts) return;
  const [, sign, whole, fraction = "", exponent = "0"] = parts;
  const scale = fraction.length - Number(exponent);
  if (Math.abs(scale) > 6200) return;
  return { units: BigInt(sign + whole + fraction), scale };
}

function fixed(value: bigint, scale: number) {
  const digits = (value < 0n ? -value : value)
    .toString()
    .padStart(scale + 1, "0");
  const integer = digits.slice(0, digits.length - scale);
  const fraction = digits.slice(integer.length).replace(/0+$/, "");
  return (value < 0 ? "-" : "") + integer + (fraction ? "." + fraction : "");
}

export function summarize(
  { columns, rows, documentMode }: GridData,
  range: Range,
) {
  let count = 0,
    nulls = 0,
    missing = 0;
  let scale = 0,
    sum = 0n,
    min = 0n,
    max = 0n;
  for (let col = range.left; col <= range.right; col++) {
    const isNumeric = !documentMode && numeric(columns[col].kind);
    for (let row = range.top; row <= range.bottom; row++) {
      const value = rows[row][col];
      if (value == null) {
        if (value === null) nulls++;
        else missing++;
        continue;
      }
      const n = decimal(value, isNumeric);
      if (!n) continue;
      if (n.scale > scale) {
        const factor = 10n ** BigInt(n.scale - scale);
        sum *= factor;
        min *= factor;
        max *= factor;
        scale = n.scale;
      }
      const units = n.units * 10n ** BigInt(scale - n.scale);
      if (!count || units < min) min = units;
      if (!count || units > max) max = units;
      sum += units;
      count++;
    }
  }

  const counts = { count, nulls, missing };
  if (!count) return { ...counts, stats: null };
  // Use at least six fractional places for a non-terminating mean, and
  // mark any rounded result. The sum and extrema are always exact.
  const extra = Math.max(6 - scale, 2);
  const numerator = (sum < 0n ? -sum : sum) * 10n ** BigInt(extra);
  const size = BigInt(count);
  const mean = (numerator + size / 2n) / size;
  return {
    ...counts,
    stats: {
      sum: fixed(sum, scale),
      average: fixed(sum < 0n ? -mean : mean, scale + extra),
      rounded: numerator % size !== 0n,
      min: fixed(min, scale),
      max: fixed(max, scale),
    },
  };
}

// Sum and sort in integer units, even when values differ beyond 53 bits.
// Only the final position on the track needs floating-point arithmetic.
export function chartTotals(
  rows: unknown[][],
  group: number,
  metric: number,
  ascending: boolean,
  documentMode = false,
) {
  const values = rows.map((row) =>
    metric === -1
      ? { units: 1n, scale: 0 }
      : decimal(row[metric], !documentMode),
  );
  const scale = values.reduce((s, n) => Math.max(s, n?.scale ?? 0), 0);
  const groups = new Map<
    string,
    { key: string; value: unknown; sum: bigint }
  >();
  values.forEach((n, i) => {
    if (!n) return;
    const value = rows[i][group];
    const key = typeof value + ":" + JSON.stringify(value);
    const entry = groups.get(key) ?? { key, value, sum: 0n };
    entry.sum += n.units * 10n ** BigInt(scale - n.scale);
    groups.set(key, entry);
  });
  const visible = Array.from(groups.values())
    .sort((a, b) =>
      a.sum === b.sum ? 0 : a.sum < b.sum === ascending ? -1 : 1,
    )
    .slice(0, 30);
  const min = visible.reduce((a, b) => (a < b.sum ? a : b.sum), 0n);
  const max = visible.reduce((a, b) => (a > b.sum ? a : b.sum), 0n);
  const percent = (units: bigint) =>
    Number((units * 10000000n) / (max - min || 1n)) / 100000;
  return {
    count: groups.size,
    zero: percent(-min),
    negative: min < 0n,
    positive: max > 0n,
    bars: visible.map(({ key, value, sum }) => ({
      key,
      value,
      total: fixed(sum, scale),
      width: percent(sum < 0n ? -sum : sum),
      sign: sum < 0n ? -1 : sum > 0n ? 1 : 0,
    })),
  };
}

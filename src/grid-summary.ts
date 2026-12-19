import type { GridData } from "./core";

export const numeric = (kind: string) =>
  !kind.endsWith("[]") &&
  /^(tinyint|smallint|integer|int|bigint|double|float|decimal|numeric|money|smallmoney|number|real|mediumint|int[248]|int32|int64|decimal128|intn)(?:$|\b)/i.test(
    kind,
  );

type Range = { top: number; bottom: number; left: number; right: number };

// Insert separators in the integral part only. Parsing via Number would
// destroy BIGINT digits, the sign of -0, or a fixed-scale decimal suffix.
export function grouped(value: string) {
  const parts = /^([+-]?)(\d{4,})((?:\.\d+)?(?:[eE][+-]?\d+)?)$/.exec(value);
  if (!parts) return value;
  const [, sign, digits, suffix] = parts;
  const first = digits.length % 3 || 3;
  let text = sign + digits.slice(0, first);
  for (let i = first; i < digits.length; i += 3)
    text += "," + digits.slice(i, i + 3);
  return text + suffix;
}

// Search accepts both the displayed number and the exact clipboard value.
// Map a raw substring onto the displayed digits without rounding or parsing.
export function groupedHit(raw: string, shown: string, query: string) {
  const direct = shown.indexOf(query);
  if (direct >= 0) return { start: direct, end: direct + query.length };
  const from = raw.indexOf(query);
  if (from < 0) return;
  let start = 0,
    end = 0,
    digit = 0;
  for (let i = 0; i < shown.length; i++) {
    if (shown[i] === ",") continue;
    if (digit === from) start = i;
    if (++digit === from + query.length) {
      end = i + 1;
      break;
    }
  }
  return { start, end };
}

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

// Compare numeric result values at the same scale. Fixed-scale SQL strings
// can be wider than the bounded arithmetic used by the selection summary.
export function sameDecimal(a: unknown, b: unknown) {
  const left = decimal(a, true);
  const right = decimal(b, true);
  if (!left || !right) {
    if (typeof a !== "string" || typeof b !== "string") return false;
    const trimScale = (s: string) => {
      const point = s.indexOf(".");
      if (point < 0) return s;
      let end = s.length;
      while (end > point + 1 && s[end - 1] === "0") end--;
      return s.slice(0, end === point + 1 ? point : end);
    };
    return trimScale(a) === trimScale(b);
  }
  const scale = Math.max(left.scale, right.scale);
  return (
    left.units * 10n ** BigInt(scale - left.scale) ===
    right.units * 10n ** BigInt(scale - right.scale)
  );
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
  label?: number,
) {
  const values = rows.map((row) =>
    metric === -1
      ? { units: 1n, scale: 0 }
      : decimal(row[metric], !documentMode),
  );
  const scale = values.reduce((s, n) => Math.max(s, n?.scale ?? 0), 0);
  const groups = new Map<
    string,
    {
      key: string;
      value: unknown;
      label: unknown;
      sum: bigint;
      indices: number[];
    }
  >();
  values.forEach((n, i) => {
    if (!n) return;
    const value = rows[i][group];
    const key = typeof value + ":" + JSON.stringify(value);
    const name = label == null ? undefined : rows[i][label];
    const entry = groups.get(key) ?? {
      key,
      value,
      label: name,
      sum: 0n,
      indices: [] as number[],
    };
    // A label is descriptive only. Never attribute a group to one of
    // several conflicting names or merge two IDs that share a name.
    if (
      entry.label !== name &&
      JSON.stringify(entry.label) !== JSON.stringify(name)
    )
      entry.label = undefined;
    entry.sum += n.units * 10n ** BigInt(scale - n.scale);
    // Only the source rows that actually contributed to this aggregate.
    entry.indices.push(i);
    groups.set(key, entry);
  });
  const ordered = Array.from(groups.values()).sort((a, b) =>
    a.sum === b.sum ? 0 : a.sum < b.sum === ascending ? -1 : 1,
  );
  const visible = ordered.slice(0, 30);
  const min = visible.reduce((a, b) => (a < b.sum ? a : b.sum), 0n);
  const max = visible.reduce((a, b) => (a > b.sum ? a : b.sum), 0n);
  const percent = (units: bigint) =>
    Number((units * 10000000n) / (max - min || 1n)) / 100000;
  return {
    count: groups.size,
    zero: percent(-min),
    negative: min < 0n,
    positive: max > 0n,
    // The display is limited to 30 bars. Export every group in the same
    // order and at the same precision, without re-running the source query.
    groups: () =>
      ordered.map(({ value, label, sum }) => ({
        value,
        label,
        total: fixed(sum, scale),
      })),
    bars: visible.map(({ key, value, label, sum, indices }) => ({
      key,
      indices,
      value,
      label,
      total: fixed(sum, scale),
      width: percent(sum < 0n ? -sum : sum),
      sign: sum < 0n ? -1 : sum > 0n ? 1 : 0,
    })),
  };
}

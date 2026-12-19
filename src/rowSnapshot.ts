import { exactNumber, type Engine, type GridData } from "./core";

export type RowOrigin = {
  tab: string;
  engine: Engine;
  connection: string;
  database: string;
  title: string;
  number: number;
  column: string;
};

export type ComparedValue = {
  value: unknown;
  kind: string;
  numeric: boolean;
};
export type Snapshot = RowOrigin & {
  savedAt: number;
  fields: Map<string, ComparedValue>;
};

export type RowAction = {
  label: string;
  run: () => void;
};

export function fieldText(field?: ComparedValue) {
  if (!field) return "필드 없음";
  const { value } = field;
  if (value === null) return "NULL";
  if (value === "") return "빈 문자열";
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

export function rawValue(field: ComparedValue) {
  return field.value === "" ? "" : fieldText(field);
}

// Quote ambiguous strings for the screen only. The copy path always uses
// the unmodified value, including tabs, trailing spaces and decimal scale.
export function compareText(field?: ComparedValue, opposite?: ComparedValue) {
  const text = fieldText(field);
  if (
    typeof field?.value === "string" &&
    !field.numeric &&
    field.value &&
    (/^(?:null|빈 문자열|필드 없음|true|false)$/i.test(text) ||
      /^\s|\s$|[\n\r\t]/.test(text) ||
      (text === fieldText(opposite) &&
        (opposite?.numeric || typeof opposite?.value !== "string")))
  )
    return JSON.stringify(text);
  return text;
}

// Highlight just the differing middle, keeping combining marks, emoji
// and the original UTF-16 spelling together. Skip expensive work on blobs.
export function changedPart(left: string, right: string) {
  if (left === right || left.length + right.length > 4096) return;
  const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const a = Array.from(segments.segment(left), (x) => x.segment);
  const b = Array.from(segments.segment(right), (x) => x.segment);
  const len = Math.min(a.length, b.length);
  let first = 0,
    tail = 0;
  while (first < len && a[first] === b[first]) first++;
  while (
    tail < len - first &&
    a[a.length - 1 - tail] === b[b.length - 1 - tail]
  )
    tail++;
  if (!first && !tail) return;
  return {
    prefix: a.slice(0, first).join("").length,
    suffix: tail ? a.slice(-tail).join("").length : 0,
  };
}

// Results are immutable. Retain just the chosen row, never the page, a
// component, a profile or a reference to a live query.
export function captureRow(
  origin: RowOrigin,
  data: GridData,
  row: number,
): Snapshot {
  const fields = new Map<string, ComparedValue>();
  data.columns.forEach(({ name, kind }, i) => {
    const value = data.rows[row][i];
    // A sparse document has no field here. Its neighbours may have one.
    if (value === undefined) return;
    fields.set(name, {
      value,
      kind,
      numeric: exactNumber(value, data.documentMode ? undefined : kind),
    });
  });
  return { ...origin, savedAt: Date.now(), fields };
}

function equal(left: ComparedValue, right: ComparedValue) {
  if (left.numeric || right.numeric)
    return (
      left.numeric === right.numeric &&
      String(left.value) === String(right.value)
    );
  if (left.value === right.value) return true;
  if (typeof left.value === "object" && typeof right.value === "object")
    return JSON.stringify(left.value) === JSON.stringify(right.value);
  return false;
}

export function compareRows(base: Snapshot, other: Snapshot) {
  // asGrid already assigned unique names to duplicate SQL result columns.
  // Use the same names as the table and JSON export, independent of order.
  const names = new Set([...base.fields.keys(), ...other.fields.keys()]);
  return Array.from(names, (name) => {
    const left = base.fields.get(name);
    const right = other.fields.get(name);
    const state =
      !left || !right ? "single" : equal(left, right) ? "same" : "different";
    const a = compareText(left, right),
      b = compareText(right, left);
    const change =
      state === "different" && left?.value != null && right?.value != null
        ? changedPart(a, b)
        : undefined;
    return { name, left, right, a, b, change, state } as const;
  });
}

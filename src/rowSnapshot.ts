import { exactNumber, type Engine, type GridData } from "./core";

export type RowOrigin = {
  tab: string;
  engine: Engine;
  connection: string;
  database: string;
  title: string;
  number: number;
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
    return { name, left, right, state } as const;
  });
}

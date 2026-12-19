import { exactNumber, exportNames, type Engine, type GridData } from "./core";
import { documentChanges, documentPath } from "./documentChanges";
import { sameDecimal } from "./grid-summary";
import { literalPattern } from "./jsonSearch";

export type RowOrigin = {
  tab: string;
  engine: Engine;
  connection: string;
  database: string;
  title: string;
  number: number;
  column: string;
  run?: { number: number; completedAt: number };
};

export type ComparedValue = {
  value: unknown;
  kind: string;
  numeric: boolean;
  originalName?: string;
};
export type Snapshot = RowOrigin & {
  savedAt: number;
  documentMode?: boolean;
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

// Compare in linear time without allocating a string per character. Snap
// only the few boundaries that reach the screen to complete graphemes.
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
function startAt(text: string, index: number) {
  if (index <= 0) return 0;
  if (index >= text.length) return text.length;
  return graphemes.segment(text).containing(index)!.index;
}
function endAt(text: string, index: number) {
  if (index >= text.length) return text.length;
  if (index <= 0) return 0;
  const unit = graphemes.segment(text).containing(index - 1)!;
  return unit.index + unit.segment.length;
}
export function changedPart(left: string, right: string) {
  if (left === right) return;
  const len = Math.min(left.length, right.length);
  let first = 0,
    tail = 0;
  while (first < len && left.charCodeAt(first) === right.charCodeAt(first))
    first++;
  const prefix = Math.min(startAt(left, first), startAt(right, first));
  while (
    tail < len - prefix &&
    left.charCodeAt(left.length - 1 - tail) ===
      right.charCodeAt(right.length - 1 - tail)
  )
    tail++;
  const suffix = Math.min(
    left.length - endAt(left, left.length - tail),
    right.length - endAt(right, right.length - tail),
  );
  if (prefix || suffix) return { prefix, suffix };
}

// A column can hold a multi-megabyte log. Its first difference or matched
// text should be visible without laying out the entire log twice.
export function comparisonPreview(
  text: string,
  change: ReturnType<typeof changedPart>,
  query: string,
) {
  const hit = query ? literalPattern(query).exec(text) : null;
  const start = hit ? startAt(text, hit.index) : (change?.prefix ?? 0);
  const end = hit
    ? endAt(text, hit.index + hit[0].length)
    : change
      ? text.length - change.suffix
      : 0;
  const length = 144;
  const from = startAt(text, Math.min(start - 56, text.length - length));
  const to = endAt(text, from + length);
  // A search highlights its own hits only. The opposite column still
  // shows context at the difference, without looking like a second hit.
  const clipped = query && !hit ? start : Math.min(end, to);
  return {
    before: (from ? "…" : "") + text.slice(from, start),
    mark: text.slice(start, clipped),
    after: text.slice(clipped, to) + (to < text.length ? "…" : ""),
    expandable: from > 0 || to < text.length,
    hit: clipped > start ? { start, end } : undefined,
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
  data.columns.forEach(({ name, kind, originalName }, i) => {
    const value = data.rows[row][i];
    // A sparse document has no field here. Its neighbours may have one.
    if (value === undefined) return;
    fields.set(name, {
      value,
      kind,
      originalName,
      numeric: exactNumber(value, data.documentMode ? undefined : kind),
    });
  });
  return {
    ...origin,
    savedAt: Date.now(),
    documentMode: data.documentMode,
    fields,
  };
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

function pair(
  name: string,
  left?: ComparedValue,
  right?: ComparedValue,
  occurrence?: number,
) {
  const state =
    !left || !right
      ? "single"
      : equal(left, right)
        ? "same"
        : left.numeric && right.numeric && sameDecimal(left.value, right.value)
          ? "format"
          : "different";
  const a = compareText(left, right),
    b = compareText(right, left);
  const change =
    state === "different" && left?.value != null && right?.value != null
      ? changedPart(a, b)
      : undefined;
  return { name, left, right, a, b, change, state, occurrence } as const;
}

function atPath(
  value: unknown,
  path: (string | number)[],
): ComparedValue | undefined {
  for (const key of path) {
    if (!value || typeof value !== "object" || !Object.hasOwn(value, key))
      return;
    value = (value as Record<string | number, unknown>)[key];
  }
  return { value, kind: typeof value, numeric: typeof value === "number" };
}

// BSON values, order-only changes and arrays of different lengths remain
// whole. If expansion is too costly, show the complete field, never a
// partial list of differences.
const pathLimit = 200;
function changedPaths(name: string, a: unknown, b: unknown) {
  if (!a || !b || typeof a !== "object" || typeof b !== "object") return;
  const changes = documentChanges(
    { [name]: a },
    { [name]: b },
    undefined,
    pathLimit + 1,
  );
  if (
    !changes.length ||
    changes.length > pathLimit ||
    changes[0].path.length < 2
  )
    return;
  return changes.map(({ name, path }) =>
    pair(name, atPath(a, path.slice(1)), atPath(b, path.slice(1))),
  );
}

// A single grid's generated id_2 may be a real alias in the other query.
// Pair by returned name and occurrence first. Allocate display names over
// the union only after matching. No stored row or query is changed.
export function compareRows(base: Snapshot, other: Snapshot) {
  type Slot = {
    name: string;
    ordinal: number;
    left?: ComparedValue;
    right?: ComparedValue;
  };
  const slots: Slot[] = [];
  const groups = new Map<string, Slot[]>();
  function align(snapshot: Snapshot, side: "left" | "right") {
    const repeats = new Map<string, number>();
    for (const [displayName, value] of snapshot.fields) {
      const name = value.originalName ?? displayName;
      const group = groups.get(name) ?? [];
      let ordinal = 0;
      if (value.originalName !== undefined) {
        ordinal = (repeats.get(name) ?? 0) + 1;
        repeats.set(name, ordinal);
      }
      if (!group[ordinal]) {
        group[ordinal] = { name, ordinal };
        slots.push(group[ordinal]);
        groups.set(name, group);
      }
      group[ordinal][side] = value;
    }
  }
  align(base, "left");
  align(other, "right");
  const names = exportNames(slots);
  return slots.map(({ left, right, ordinal }, i) => {
    const name = names[i];
    const field = pair(name, left, right, ordinal ? ordinal + 1 : undefined);
    const paths =
      field.state === "different"
        ? changedPaths(name, left?.value, right?.value)
        : undefined;
    // Only a document can have both a literal dotted key and a nested path.
    const literalPath =
      (base.documentMode || other.documentMode) && /[.\[\]]/.test(name);
    return { ...field, paths, name: literalPath ? documentPath([name]) : name };
  });
}

// A duplicate's display name can change when the other query reserves its
// suffix. Resolve the selected value from the same pairs used by the body.
export function comparisonAnchor(
  row: Snapshot,
  fields: ReturnType<typeof compareRows>,
  side: "left" | "right",
) {
  const selected = row.fields.get(row.column);
  const match = selected && fields.find((field) => field[side] === selected);
  if (!match) return { name: row.column, text: compareText(selected) };
  return { name: match.name, text: side === "left" ? match.a : match.b };
}

export type ComparisonScope = "all" | "different" | "single" | "format";

// Use the result values, not screen formatting or placeholders. JSON omits
// missing sides while preserving actual nulls and exact decimal strings.
export function comparisonJson(rows: ReturnType<typeof pair>[]) {
  return JSON.stringify(
    rows.map(({ name, left, right }) => ({
      field: name,
      baseline: left?.value,
      current: right?.value,
    })),
    null,
    2,
  );
}
export function visibleFields(
  fields: ReturnType<typeof compareRows>,
  scope: ComparisonScope,
  query: string,
) {
  const search = query && literalPattern(query);
  const matches = ({ name, a, b }: ReturnType<typeof pair>) =>
    !search || [name, a, b].some((s) => search.test(s));
  const visible: ReturnType<typeof pair>[] = [];
  for (const field of fields) {
    if (scope !== "all" && field.state !== scope) continue;
    if (field.paths && (query || scope === "different")) {
      const hits = field.paths.filter(matches);
      if (hits.length) {
        visible.push(...hits);
        continue;
      }
    }
    if (matches(field)) visible.push(field);
  }
  return visible;
}

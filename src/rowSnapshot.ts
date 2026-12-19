import { exactNumber, type Engine, type GridData } from "./core";
import { documentChanges, documentPath } from "./documentChanges";
import { literalPattern } from "./jsonSearch";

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
  const clipped = Math.min(end, to);
  return {
    before: (from ? "…" : "") + text.slice(from, start),
    mark: text.slice(start, clipped),
    after: text.slice(clipped, to) + (to < text.length ? "…" : ""),
    expandable: from > 0 || to < text.length,
    hit: end > start ? { start, end } : undefined,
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

function pair(name: string, left?: ComparedValue, right?: ComparedValue) {
  const state =
    !left || !right ? "single" : equal(left, right) ? "same" : "different";
  const a = compareText(left, right),
    b = compareText(right, left);
  const change =
    state === "different" && left?.value != null && right?.value != null
      ? changedPart(a, b)
      : undefined;
  return { name, left, right, a, b, change, state } as const;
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

export function compareRows(base: Snapshot, other: Snapshot) {
  // asGrid already assigned unique names to duplicate SQL result columns.
  // Use the same names as the table and JSON export, independent of order.
  const names = new Set([...base.fields.keys(), ...other.fields.keys()]);
  return Array.from(names, (name) => {
    const left = base.fields.get(name);
    const right = other.fields.get(name);
    const field = pair(name, left, right);
    const paths =
      field.state === "different"
        ? changedPaths(name, left?.value, right?.value)
        : undefined;
    return { ...field, paths };
  });
}

export type ComparisonScope = "all" | "different" | "single";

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
    if (matches(field))
      visible.push(
        /[.\[\]]/.test(field.name)
          ? { ...field, name: documentPath([field.name]) }
          : field,
      );
  }
  return visible;
}

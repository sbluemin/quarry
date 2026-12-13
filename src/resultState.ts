import {
  display,
  equality,
  sql,
  sqlLiteral,
  type Column,
  type Engine,
  type GridData,
  type ForeignKey,
} from "./core";
import { numeric } from "./grid-summary";

export type FilterMode = "replace" | "and" | "or" | "exclude";

const binary =
  /^(binary|varbinary|(?:tiny|medium|long)?blob|image|geometry|bit\b|rowversion)/i;

export function referenceLinks(
  engine: Engine,
  keys: ForeignKey[],
  data: GridData,
  cell: { row: number; col: number },
) {
  const row = data.rows[cell.row];
  if (!row || !sql(engine)) return [];
  const source = data.columns[cell.col]?.name;
  return keys.flatMap((key) => {
    if (!key.columns.some((part) => part.source === source)) return [];
    const predicates: string[] = [],
      labels: string[] = [];
    for (const part of key.columns) {
      const i = data.columns.findIndex((c) => c.name === part.source);
      const value = row[i];
      if (i < 0 || value == null || binary.test(data.columns[i].kind))
        return [];
      const condition = equality(
        engine,
        part.target,
        value,
        numeric(data.columns[i].kind),
      );
      if (!condition) return [];
      predicates.push(condition);
      labels.push(part.target + " = " + display(value));
    }
    return [
      {
        key,
        filter: predicates.join(" AND "),
        text: key.table + "에서 " + labels.join(", ") + " 열기",
      },
    ];
  });
}

// The predicate comes from equality(), including identifier and literal quoting.
// Preserve the original JSON text (in particular 64-bit numbers in a draft).
export function composeFilter(
  engine: Engine,
  previous: string,
  predicate: string,
  mode: FilterMode,
  nullTest: string | null,
) {
  const base = previous.trim();
  if (mode === "replace") return predicate;
  const mongo = engine === "mongodb";
  let next = predicate;
  if (mode === "exclude") {
    if (mongo) next = '{"$nor":[' + predicate + "]}";
    else if (predicate === nullTest)
      next = predicate.replace(/ IS NULL$/, " IS NOT NULL");
    // SQL UNKNOWN would otherwise hide the null rows, too.
    else next = "(NOT (" + predicate + ") OR " + nullTest + ")";
  }
  if (!base) return next;
  if (mongo) {
    const op = mode === "or" ? "$or" : "$and";
    return '{"' + op + '":[' + base + "," + next + "]}";
  }
  return "(" + base + (mode === "or" ? ") OR (" : ") AND (") + next + ")";
}

export function canExportCommand(engine: Engine, query: string) {
  if (engine === "redis" || engine === "redisCluster") return false;
  if (engine !== "mongodb") return true;
  try {
    const command = JSON.parse(query);
    return (
      ["find", "aggregate"].includes(Object.keys(command)[0]) &&
      !command.tailable &&
      !command.explain
    );
  } catch {
    return false;
  }
}

export type ChartSettings = {
  group: number;
  metric: number;
  label?: number;
  ascending: boolean;
};

export function defaultChart(
  columns: Column[],
  leaderboard = false,
): ChartSettings {
  return {
    group: Math.max(
      0,
      columns.findIndex((c) =>
        /^(status|category|city|state|type|channel)$/i.test(c.name),
      ),
    ),
    metric: leaderboard
      ? columns.findIndex((c) => c.name === "score" && numeric(c.kind))
      : -1,
    ascending: false,
  };
}

// A reordered projection or two columns with the same name must never
// silently bind a saved metric to a different column.
export function remapChart(
  prev: ChartSettings,
  before: Column[],
  after: Column[],
): ChartSettings | undefined {
  function locate(index: number) {
    const col = before[index];
    if (!col) return -1;
    let occurrence = before
      .slice(0, index)
      .filter((c) => c.name === col.name).length;
    return after.findIndex(
      (c) =>
        c.name === col.name &&
        c.originalName === col.originalName &&
        occurrence-- === 0 &&
        (c.kind === col.kind || (numeric(c.kind) && numeric(col.kind))),
    );
  }
  const group = locate(prev.group);
  const metric = prev.metric === -1 ? -1 : locate(prev.metric);
  if (group < 0 || (prev.metric !== -1 && metric < 0)) return;
  const label = prev.label == null ? -1 : locate(prev.label);
  return {
    group,
    metric,
    ascending: prev.ascending,
    ...(label >= 0 && { label }),
  };
}

type Cell = { row: number; col: number };
type GridSelection = Cell & { anchor?: Cell };
export function bounds(s: GridSelection) {
  const a = s.anchor ?? s;
  return {
    top: Math.min(s.row, a.row),
    bottom: Math.max(s.row, a.row),
    left: Math.min(s.col, a.col),
    right: Math.max(s.col, a.col),
  };
}

export function rangeData(data: GridData, selection: GridSelection): GridData {
  const { left, right, top, bottom } = bounds(selection);
  return {
    documentMode: data.documentMode,
    columns: data.columns.slice(left, right + 1),
    rows: data.rows
      .slice(top, bottom + 1)
      .map((row) => row.slice(left, right + 1)),
  };
}

export function selectedRows(
  data: GridData,
  selection?: { row: number; anchor?: { row: number } },
) {
  if (!selection || !data.rows[selection.row]) return;
  const end = selection.anchor?.row ?? selection.row;
  return {
    start: Math.min(end, selection.row),
    stop: Math.max(end, selection.row) + 1,
  };
}

// Copy a complete predicate suffix, so it can follow a different column
// name in a second table. Never silently drop NULLs or unrepresentable cells.
export function sqlInList(engine: Engine, { columns, rows }: GridData) {
  if (!sql(engine) || columns.length !== 1 || rows.length < 2) return;
  const { kind } = columns[0];
  if (binary.test(kind)) return;
  const number = numeric(kind);
  const literals = new Set<string>();
  for (const [v] of rows) {
    // SQL DECIMAL and BIGINT may be lossless strings. Do not coerce text IDs.
    const literal =
      number && typeof v === "string" && /^-?\d+(?:\.\d+)?$/.test(v)
        ? v
        : sqlLiteral(engine, v);
    if (literal === null) return;
    literals.add(literal);
  }
  const text = "IN (" + [...literals].join(", ") + ")";
  if (new TextEncoder().encode(text).length > 63000) return;
  return { text, count: literals.size };
}

import type { Column, Engine, GridData } from "./core";
import { numeric } from "./grid-summary";

export type FilterMode = "replace" | "and" | "or" | "exclude";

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
        occurrence-- === 0 &&
        (c.kind === col.kind || (numeric(c.kind) && numeric(col.kind))),
    );
  }
  const group = locate(prev.group);
  const metric = prev.metric === -1 ? -1 : locate(prev.metric);
  if (group < 0 || (prev.metric !== -1 && metric < 0)) return;
  return { ...prev, group, metric };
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

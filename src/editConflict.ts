import {
  display,
  pretty,
  redis,
  sql,
  type Doc,
  type Edit,
  type Engine,
} from "./core";

type Change = {
  key: string;
  label: string;
  previous?: string;
  server?: string;
  draft?: string;
  overlap: boolean;
};
export type Conflict = {
  latest: Edit;
  converged: boolean;
  changes: Change[];
  server: Doc;
  draft: Doc;
};
export type Choices = ReadonlyMap<string, "server" | "draft">;

function record(v: unknown): v is Doc {
  return !!v && typeof v === "object" && !Array.isArray(v);
}

export function isConflict(v: unknown): v is { current: Doc } {
  return record(v) && v.code === "QUARRY_EDIT_CONFLICT" && record(v.current);
}

// A fresh baseline is explicit. Retrying still goes through the normal
// conditional write. MongoDB documents merge only at top-level boundaries.
export function prepareConflict(
  engine: Engine,
  edit: Edit,
  data: Doc,
  server: Doc,
): Conflict | undefined {
  if (edit.mode !== "update") return;
  let before: Doc;
  let draft: Doc;
  let latest: Edit;
  let label: string | undefined;
  if (sql(engine)) {
    if (
      !edit.row ||
      edit.columns.some(
        ({ name, primary }, i) =>
          !Object.hasOwn(server, name) ||
          (primary && server[name] !== edit.row![i]),
      )
    )
      return;
    before = Object.fromEntries(
      edit.columns.map(({ name }, i) => [name, edit.row![i]]),
    );
    draft = { ...before, ...data };
    latest = { ...edit, row: edit.columns.map(({ name }) => server[name]) };
  } else if (redis(engine)) {
    const kind = edit.target.object?.kind;
    const key = kind === "zset" ? "score" : "value";
    const index = edit.columns.findIndex((c) => c.name === key);
    if (
      !edit.row ||
      index < 0 ||
      typeof server[key] !== "string" ||
      data[key] == null
    )
      return;
    label =
      kind === "hash"
        ? display(edit.row[0])
        : kind === "list"
          ? "[" + display(edit.row[0]) + "]"
          : key === "score"
            ? "점수"
            : "값";
    before = { [key]: edit.row[index] };
    draft = { [key]: String(data[key]) };
    server = { [key]: server[key] };
    const row = edit.row.slice();
    row[index] = server[key];
    latest = { ...edit, row };
  } else {
    if (
      !edit.doc ||
      !Object.hasOwn(server, "_id") ||
      pretty(edit.doc._id) !== pretty(server._id)
    )
      return;
    before = edit.doc;
    draft = data;
    latest = { ...edit, doc: server };
  }
  const format = (doc: Doc, key: string) => {
    if (!Object.hasOwn(doc, key)) return undefined;
    const v = doc[key];
    if (engine === "mongodb") return pretty(v);
    if (v === null) return "NULL";
    const text = display(v);
    return text &&
      text !== "NULL" &&
      text === text.trim() &&
      !text.startsWith('"')
      ? text
      : JSON.stringify(text);
  };
  const changes: Change[] = [];
  for (const key of new Set([...Object.keys(before), ...Object.keys(server)])) {
    const previous = format(before, key);
    const current = format(server, key);
    if (previous === current) continue;
    const mine = format(draft, key);
    changes.push({
      key,
      label: label ?? key,
      previous,
      server: current,
      draft: mine,
      overlap: previous !== mine && current !== mine,
    });
  }
  if (!changes.length) return;
  // A matching value does not imply a requested Redis expiry was applied.
  const converged =
    engine === "mongodb"
      ? pretty(draft) === pretty(server)
      : (!redis(engine) || data.ttl == null) &&
        Object.keys(draft).every(
          (key) => format(draft, key) === format(server, key),
        );
  return { latest, changes, server, draft, converged };
}

export function resolveConflict(
  plan: Conflict,
  choices: Choices,
): Doc | undefined {
  const { changes, server, draft } = plan;
  const fromServer = new Set<string>();
  for (const { key, overlap } of changes) {
    if (overlap && !choices.has(key)) return;
    if (!overlap || choices.get(key) === "server") fromServer.add(key);
  }
  const keys = new Set([...Object.keys(server), ...Object.keys(draft)]);
  return Object.fromEntries(
    Array.from(keys).flatMap((key) => {
      const doc = fromServer.has(key) ? server : draft;
      return Object.hasOwn(doc, key) ? [[key, doc[key]]] : [];
    }),
  );
}

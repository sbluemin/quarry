import {
  display,
  pretty,
  redis,
  sql,
  type Doc,
  type Edit,
  type Engine,
} from "./core";
import { documentChanges, applyServerFields } from "./documentChanges";

type Change = {
  key: string;
  label: string;
  previous?: string;
  server?: string;
  draft?: string;
  overlap: boolean;
  wholeArray?: boolean;
  path?: (string | number)[];
};
export type Conflict = {
  latest: Edit;
  existing?: boolean;
  expiry?: boolean;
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
// conditional write, including after a second concurrent change.
export function prepareConflict(
  engine: Engine,
  edit: Edit,
  data: Doc,
  server: Doc,
): Conflict | undefined {
  if (edit.mode !== "update" && !(redis(engine) && edit.mode === "ttl")) return;
  const entry = prepareValueConflict(engine, edit, data, server);
  if (
    !redis(engine) ||
    data.ttl == null ||
    typeof server.expiresAt !== "number" ||
    typeof server.ttl !== "number"
  )
    return entry;
  const duration = (n: unknown) => (n === -1 ? "무기한" : n + "초");
  return {
    expiry: true,
    latest: {
      ...(entry?.latest ?? edit),
      expiresAt: server.expiresAt,
      ttl: server.ttl,
    },
    converged: false,
    // Choosing the server means KEEP, never rewrite the observed TTL.
    server: entry?.server ?? {},
    draft: { ...entry?.draft, ttl: data.ttl },
    changes: [
      ...(entry?.changes ?? []).map((change) =>
        entry?.existing
          ? {
              ...change,
              previous: "추가 전",
              overlap: change.draft !== change.server,
            }
          : change,
      ),
      {
        key: "ttl",
        label: "만료 시간",
        previous: duration(edit.ttl),
        server: duration(server.ttl),
        draft: duration(data.ttl),
        overlap: true,
      },
    ],
  };
}

function prepareValueConflict(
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
      !edit.row &&
      data.onlyIfAbsent === true &&
      (kind === "hash" || kind === "zset")
    ) {
      const member = kind === "hash" ? data.field : data.value;
      const old = server[key];
      if (
        index !== 1 ||
        typeof member !== "string" ||
        typeof old !== "string" ||
        data[key] == null
      )
        return;
      const input = String(data[key]);
      return {
        existing: true,
        latest: { ...edit, row: [member, old] },
        converged: old === input && data.ttl == null,
        server: { [key]: old },
        draft: { [key]: input },
        changes: [
          {
            key,
            label: member,
            server: JSON.stringify(old),
            draft: JSON.stringify(input),
            overlap: false,
          },
        ],
      };
    }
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
    latest = { ...edit, doc: server };
    const changes = documentChanges(edit.doc, server, data).map(
      ({ name, path, before, after, draft, wholeArray }) => ({
        key: name,
        label: name,
        path,
        wholeArray,
        previous: before,
        server: after,
        draft,
        overlap: before !== draft && after !== draft,
      }),
    );
    if (!changes.length) return;
    return {
      latest,
      changes,
      server,
      draft: data,
      converged: pretty(data) === pretty(server),
    };
  }
  const format = (doc: Doc, key: string) => {
    if (!Object.hasOwn(doc, key)) return undefined;
    const v = doc[key];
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
    (!redis(engine) || data.ttl == null) &&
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
  if (plan.latest.doc)
    return applyServerFields(
      draft,
      server,
      changes.filter((c) => fromServer.has(c.key)).map((c) => c.path!),
    );
  const keys = new Set([...Object.keys(server), ...Object.keys(draft)]);
  return Object.fromEntries(
    Array.from(keys).flatMap((key) => {
      const doc = fromServer.has(key) ? server : draft;
      return Object.hasOwn(doc, key) ? [[key, doc[key]]] : [];
    }),
  );
}

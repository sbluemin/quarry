import { pretty, type Doc } from "./core";

type Path = (string | number)[];
type Entry = {
  name: string;
  path: Path;
  before?: string;
  after?: string;
  draft?: string;
};

function label(path: Path) {
  // Keep a literal dotted field distinct from a nested path.
  return (
    path
      .map((part, i) => {
        if (typeof part === "number") return "[" + part + "]";
        if (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(part))
          return (i ? "." : "") + part;
        return "[" + JSON.stringify(part) + "]";
      })
      .join("") || "(문서)"
  );
}

function record(value: unknown): value is Doc {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

const field = (doc: Doc, key: string) =>
  Object.hasOwn(doc, key) ? doc[key] : undefined;

function reordered(a: Doc, b: Doc) {
  const keys = Object.keys(b).filter((key) => Object.hasOwn(a, key));
  return Object.keys(a)
    .filter((key) => Object.hasOwn(b, key))
    .some((key, i) => key !== keys[i]);
}

// Preview positional changes, but never merge two concurrent edits to an
// array by index. EJSON wrappers and changes of type are also single values.
export function documentChanges(before: Doc, after: Doc, draft?: Doc): Entry[] {
  const changes: Entry[] = [];
  function visit(path: Path, a: unknown, b: unknown, mine?: unknown) {
    if (a === b) return;
    if (record(a) && record(b) && (!draft || record(mine))) {
      const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
      const atomic =
        path.length > 0 &&
        [a, b, mine].some(
          (doc) =>
            record(doc) && Object.keys(doc).some((k) => k.startsWith("$")),
        );
      if (
        !atomic &&
        !reordered(a, b) &&
        (!record(mine) || !reordered(a, mine))
      ) {
        for (const key of keys)
          visit(
            [...path, key],
            field(a, key),
            field(b, key),
            record(mine) ? field(mine, key) : undefined,
          );
        return;
      }
    }
    if (
      !draft &&
      Array.isArray(a) &&
      Array.isArray(b) &&
      a.length === b.length
    ) {
      a.forEach((value, index) => visit([...path, index], value, b[index]));
      return;
    }
    const from = pretty(a),
      to = pretty(b);
    if (from !== to)
      changes.push({
        name: label(path),
        path,
        before: from,
        after: to,
        draft: pretty(mine),
      });
  }
  visit([], before, after, draft);
  return changes;
}

export function applyServerFields(draft: Doc, server: Doc, paths: Path[]): Doc {
  const merged = structuredClone(draft);
  for (const path of paths) {
    if (!path.length) return structuredClone(server);
    let from = server,
      to = merged;
    for (const key of path.slice(0, -1)) {
      // Only parents present as objects in all three versions are traversed.
      from = from[key] as Doc;
      to = to[key] as Doc;
    }
    const key = path.at(-1)!;
    if (!Object.hasOwn(from, key)) delete to[key];
    else
      Object.defineProperty(to, key, {
        value: from[key],
        enumerable: true,
        writable: true,
        configurable: true,
      });
  }
  return merged;
}

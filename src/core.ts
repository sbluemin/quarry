import { mongoKind } from "./mongoFields";
import { numeric } from "./grid-summary";
import { invoke } from "@tauri-apps/api/core";
export const engines = {
  mysql: ["MySQL", 3306, "#167da8"],
  mariadb: ["MariaDB", 3306, "#405b78"],
  sqlserver: ["SQL Server", 1433, "#ba4549"],
  postgresql: ["PostgreSQL", 5432, "#336791"],
  redis: ["Redis", 6379, "#de4437"],
  redisCluster: ["Redis Cluster", 6379, "#de4437"],
  mongodb: ["MongoDB", 27017, "#1c9b58"],
} as const;
export type Engine = keyof typeof engines;
export const redis = (e: Engine) => e === "redis" || e === "redisCluster";
export const sql = (e: Engine) => !redis(e) && e !== "mongodb";
export interface Profile {
  id: string;
  name: string;
  engine: Engine;
  host: string;
  port: number;
  username: string;
  database: string;
  tls: boolean;
  trustCert: boolean;
  authSource: string;
  readOnly: boolean;
  color: string;
}
export function initialProfile(engine: Engine = "mysql"): Profile {
  return {
    id: "",
    engine,
    name: "",
    host: "127.0.0.1",
    port: engines[engine][1],
    username: engine === "postgresql" ? "postgres" : "",
    database: redis(engine) ? "0" : engine === "postgresql" ? "postgres" : "",
    tls: engine === "sqlserver",
    trustCert: false,
    authSource: "admin",
    readOnly: true,
    color: "#109484",
  };
}
export type DbObject = { name: string; schema: string; kind: string };
export type Column = {
  name: string;
  originalName?: string;
  kind: string;
  primary?: boolean;
  nullable?: boolean;
  generated?: boolean;
};
export type Doc = Record<string, unknown>;
export type ForeignKey = {
  name: string;
  schema: string;
  table: string;
  columns: { source: string; target: string }[];
};
export type Action =
  | "test"
  | "databases"
  | "objects"
  | "browse"
  | "count"
  | "describe"
  | "execute"
  | "insert"
  | "update"
  | "removeEntry"
  | "delete";
export type Request = {
  action: Action;
  database?: string;
  schema?: string;
  object?: string;
  query?: string;
  filter?: string;
  sort?: string;
  desc?: boolean;
  limit?: number;
  offset?: number;
  cursor?: string;
  key?: Doc;
  original?: Doc;
  data?: Doc;
  confirmed?: boolean;
};
export interface Output {
  foreignKeys?: ForeignKey[];
  extraResults?: Output[];
  objects: DbObject[];
  columns: Column[];
  rows: unknown[][];
  documents: Doc[];
  sourceQuery?: string;
  insertedKey?: Doc;
  affected: number | null;
  more: boolean;
  cursor: string;
  message: string;
  elapsedMs: number;
}
export type Target = { id: string; database: string; object?: DbObject };
export const objectKey = (t: Target) =>
  JSON.stringify([t.id, t.database, t.object?.schema, t.object?.name]);

export type BrowseSettings = {
  filter: string;
  sort?: string;
  desc?: boolean;
  limit?: number;
};
export type Tab = Target & {
  priorIssue?: RunIssue;
  browse?: BrowseSettings;
  independent?: boolean;
  uid: string;
  title: string;
  pinned?: boolean;
  text?: string;
  bookmarkId?: string;
  copyOf?: string;
  limit?: number;
};
export type ConsoleDraft = { text: string; limit: number };
export type RunIssue = { message: string; status: "실패" | "대기 취소" };
export type Snippet = Target & {
  issue?: RunIssue;
  bookmarkId?: string;
  limit?: number;
  label: string;
  query: string;
  date: number;
  ms?: number;
  result?: string;
};
export type Edit = {
  mode: "insert" | "update" | "delete" | "ttl" | "removeEntry";
  target: Target;
  columns: Column[];
  column?: number;
  row?: unknown[];
  template?: unknown[];
  lastEntry?: boolean;
  listPosition?: { size: number; nearby?: [number, string][]; digest?: string };
  keySnapshot?: {
    type: string;
    size: number;
    rows: unknown[][];
    digest?: string;
  };
  doc?: Doc;
  ttl?: number;
  expiresAt?: number;
};
export type GridData = {
  columns: Column[];
  rows: unknown[][];
  documentMode?: boolean;
};
export const uid = () =>
  Array.from(crypto.getRandomValues(new Uint32Array(4)), (x) =>
    x.toString(16).padStart(8, "0"),
  ).join("");
export const api = {
  startup: () => invoke<[Profile[], boolean]>("startup"),
  demos: () => invoke<Profile[]>("add_demos"),
  save: (profile: Profile, password: string | null) =>
    invoke<Profile>("save_profile", { profile, password }),
  test: (profile: Profile, password: string | null) =>
    invoke<Output>("test_profile", { profile, password }),
  remove: (id: string) => invoke<void>("remove_profile", { id }),
  run: (id: string, request: Request, job = uid()) =>
    invoke<Output>("run", { id, request, job }),
  cancel: (job: string) => invoke("cancel", { job }),
  export: (name: string, format: string, data: string) =>
    invoke<boolean>("export_file", { name, format, data }),
};
export function pretty(v: unknown) {
  return JSON.stringify(v, null, 2);
}
export function display(v: unknown): string {
  if (v === null) return "NULL";
  if (v === undefined) return "";
  if (typeof v !== "object") return String(v);
  const obj = v as Doc;
  if (Object.keys(obj).length === 1) {
    for (const k of [
      "$oid",
      "$date",
      "$numberInt",
      "$numberLong",
      "$numberInt",
      "$numberDecimal",
      "$numberDouble",
    ]) {
      if (typeof obj[k] === "string") return String(obj[k]);
    }
  }
  return JSON.stringify(v);
}
export function asGrid(
  out: Pick<Output, "columns" | "rows" | "documents">,
  documentMode: boolean,
): GridData {
  if (!documentMode) {
    // Assign names once, before a selection drops any preceding duplicate.
    const names = exportNames(out.columns);
    return {
      columns: out.columns.map((column, i) =>
        names[i] === column.name
          ? column
          : { ...column, originalName: column.name, name: names[i] },
      ),
      rows: out.rows,
    };
  }
  const fields = Array.from(
    new Set(out.documents.flatMap((d) => Object.keys(d))),
  );
  const columns = fields.map((name) => {
    const example = out.documents.find(
      (d) => Object.hasOwn(d, name) && d[name] != null,
    )?.[name];
    const kind = name === "_id" ? "id" : mongoKind(example);
    return { name, kind, primary: name === "_id" };
  });
  return {
    columns,
    documentMode: true,
    rows: out.documents.map((d) =>
      fields.map((k) => (Object.hasOwn(d, k) ? d[k] : undefined)),
    ),
  };
}
// Reserve every literal name before numbering repeats. A generated id_2
// must never mask an actual id_2 later in the result or on the other side
// of a comparison. Keep this in sync with export::unique_names in Rust.
export function exportNames(columns: readonly { name: string }[]) {
  const reserved = new Set(columns.map((c) => c.name));
  const next = new Map<string, number>();
  return columns.map(({ name }) => {
    let suffix = next.get(name);
    if (suffix === undefined) {
      next.set(name, 2);
      return name;
    }
    while (reserved.has(name + "_" + suffix)) suffix++;
    next.set(name, suffix + 1);
    return name + "_" + suffix;
  });
}

export function columnLabel(name: string) {
  return !name || /^\s|\s$|[\n\r\t]/.test(name) ? JSON.stringify(name) : name;
}
export function records({ columns, rows }: GridData) {
  const names = exportNames(columns);
  return rows.map((row) =>
    Object.fromEntries(names.map((name, i) => [name, row[i]])),
  );
}
export function exactNumber(value: unknown, kind?: string) {
  return (
    typeof value === "number" ||
    (!!kind &&
      numeric(kind) &&
      typeof value === "string" &&
      /^-?\d+(?:\.\d+)?$/.test(value))
  );
}
export function csv({ columns, rows, documentMode }: GridData) {
  const field = (v: unknown, kind?: string) => {
    if (v == null) return "";
    let text = typeof v === "object" ? JSON.stringify(v) : String(v);
    if (
      typeof v === "string" &&
      /^([\s]*[=+@-]|[\t\r])/.test(text) &&
      !exactNumber(v, kind)
    )
      text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  return (
    "\ufeff" +
    [exportNames(columns), ...rows]
      .map((row, i) =>
        row
          .map((value, j) =>
            field(value, i && !documentMode ? columns[j]?.kind : undefined),
          )
          .join(","),
      )
      .join("\r\n")
  );
}
export async function copy(
  value: string,
  notify: (message: string, kind?: "copied") => void,
  receipt = "복사됨",
) {
  try {
    await navigator.clipboard.writeText(value);
    notify(receipt, "copied");
  } catch {
    notify("복사하지 못했습니다. 텍스트를 선택해 복사하세요.");
  }
}

function identifier(engine: Engine, name: string) {
  const ms = engine === "sqlserver";
  const close = ms ? "]" : engine === "postgresql" ? '"' : "`";
  return (ms ? "[" : close) + name.replaceAll(close, close + close) + close;
}

export function qualifiedName(engine: Engine, db: string, object: DbObject) {
  if (redis(engine)) return object.name;
  if (engine === "mongodb") return db ? db + "." + object.name : object.name;
  const parts = db && engine !== "postgresql" ? [db] : [];
  if (engine === "postgresql") parts.push(object.schema || "public");
  if (engine === "sqlserver") parts.push(object.schema || "dbo");
  return [...parts, object.name]
    .map((part) => identifier(engine, part))
    .join(".");
}

export function defaultQuery(p: Profile, obj?: DbObject) {
  const name = obj?.name;
  if (p.engine === "mongodb")
    return pretty(
      name ? { find: name, filter: {}, limit: 100 } : { listCollections: 1 },
    );
  if (redis(p.engine)) return name ? "TYPE " + JSON.stringify(name) : "PING";
  if (!name)
    return p.engine === "sqlserver"
      ? "SELECT @@VERSION AS version;"
      : "SELECT VERSION() AS version;";
  const from = qualifiedName(p.engine, "", obj);
  return p.engine === "sqlserver"
    ? "SELECT TOP (100) *\nFROM " + from + ";"
    : "SELECT *\nFROM " + from + "\nLIMIT 100;";
}
export function load<T>(key: string, initial: T): T {
  try {
    return JSON.parse(localStorage.getItem(key) ?? "null") ?? initial;
  } catch {
    return initial;
  }
}
export function save(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}
// Construct a single literal equality predicate for the cell menu.
// Reject dialect-dependent escapes rather than interpolating ambiguous text.
export function equality(
  engine: Engine,
  name: string,
  v: unknown,
  kind = "",
): string | null {
  if (redis(engine) || v === undefined) return null;
  if (engine === "mongodb") {
    if (name.startsWith("$") || name.includes(".")) return null;
    return JSON.stringify({ [name]: { $eq: v } });
  }
  const ident = identifier(engine, name);
  if (v === null) return ident + " IS NULL";
  if (numeric(kind) && typeof v === "string" && /^-?\d+(?:\.\d+)?$/.test(v))
    return ident + " = " + v;
  const literal = sqlLiteral(engine, v, kind);
  return literal === null ? null : ident + " = " + literal;
}

export function sqlLiteral(
  engine: Engine,
  v: unknown,
  kind = "",
): string | null {
  if (!sql(engine)) return null;
  if (engine === "postgresql") {
    // PostgreSQL has no equality operator for json. bytea is displayed
    // as hex, but comparing it to the literal '0x…' would match ASCII.
    if (kind === "json") return null;
    if (kind === "bytea")
      return typeof v === "string" &&
        v.length <= 3000 &&
        /^0x(?:[0-9a-f]{2})*$/i.test(v)
        ? "pg_catalog.decode('" + v.slice(2) + "', 'hex')"
        : null;
  }
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  if (typeof v === "boolean")
    return engine === "postgresql" ? (v ? "TRUE" : "FALSE") : String(Number(v));
  if (
    typeof v !== "string" ||
    /[\\\0\n\r;#]|--|\/\*/.test(v) ||
    v.length > 3000
  )
    return null;
  return (
    (engine === "sqlserver" ? "N" : "") + "'" + v.replaceAll("'", "''") + "'"
  );
}

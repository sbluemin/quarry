import {
  insertCompletionText,
  pickedCompletion,
  snippetCompletion,
  type Completion,
  type CompletionContext,
  type CompletionSource,
} from "@codemirror/autocomplete";
import {
  MariaSQL,
  MSSQL,
  MySQL,
  PostgreSQL,
  SQLDialect,
} from "@codemirror/lang-sql";
import { ensureSyntaxTree } from "@codemirror/language";
import type { DbObject, Engine } from "../core";
import type { AssistCatalog } from "./types";

type Token = { raw: string; type: string; from: number; to: number };
type Reference = { object: DbObject; alias?: string };
const startTable = /^(FROM|JOIN|UPDATE|INTO)$/i;
const endTable = /^(ON|WHERE|GROUP|ORDER|HAVING|LIMIT|SET|VALUES|OFFSET)$/i;
const tableAlias = /^(Identifier|QuotedIdentifier)$/;
const variable = /^[\p{L}\p{N}_$]*$/u;
const words = (s?: string) =>
  (s ?? "").toUpperCase().split(/\s+/).filter(Boolean);
const equal = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

function name(token: Token) {
  if (token.type !== "QuotedIdentifier") return token.raw;
  const close = token.raw.at(-1)!;
  return token.raw.slice(1, -1).replaceAll(close + close, close);
}

// Lezer already knows each dialect's comments, strings and statement separators.
// Walk only this SELECT's scope, including the FROM after the caret.
function scope({ state, pos }: CompletionContext) {
  const tree = ensureSyntaxTree(state, state.doc.length, 20);
  if (!tree) return null;
  const at = tree.resolveInner(pos, -1);
  if (/Comment$|^(String|Bits|Bytes|Number|SpecialVar)$/.test(at.name))
    return null;
  let statement = tree.topNode.childBefore(pos);
  while (statement?.name.endsWith("Comment")) statement = statement.prevSibling;
  if (!statement || (statement.to <= pos && statement.lastChild?.name === ";"))
    return [];
  for (
    let node = at.parent;
    node && node.name !== "Statement";
    node = node.parent
  ) {
    if (
      node.name === "Parens" &&
      node
        .getChildren("Keyword")
        .some((k) => /^select$/i.test(state.sliceDoc(k.from, k.to)))
    ) {
      statement = node;
      break;
    }
  }
  const tokens: Token[] = [];
  statement.cursor().iterate(({ name: type, from, to }) => {
    if (type === "Statement" || type === "CompositeIdentifier") return;
    if (
      type === "Parens" &&
      (from === statement.from ||
        (from < pos &&
          (pos < to || (pos === to && state.sliceDoc(to - 1, to) !== ")"))))
    )
      return;
    if (from === to || type.endsWith("Comment")) return false;
    const prev = tokens.at(-1);
    const raw = state.sliceDoc(from, to);
    // Doubled identifier delimiters are emitted as adjacent quoted tokens.
    if (
      type === "QuotedIdentifier" &&
      prev?.type === type &&
      prev.to === from
    ) {
      prev.raw += raw;
      prev.to = to;
    } else tokens.push({ raw, type, from, to });
    return false;
  });
  const union = (t: Token) => /^(UNION|EXCEPT|INTERSECT)$/i.test(t.raw);
  const first = tokens.findLastIndex((t) => t.to <= pos && union(t)) + 1;
  const last = tokens.findIndex((t) => t.from >= pos && union(t));
  return tokens.slice(first, last < 0 ? undefined : last);
}

function lookup(catalog: AssistCatalog, path: string[]) {
  const parts = [...path];
  const label = parts.pop();
  if (!label) return;
  const postgres = catalog.engine === "postgresql";
  const schema =
    postgres || catalog.engine === "sqlserver" ? parts.pop() : undefined;
  if (postgres && parts.length) return;
  if (parts.length && (parts.length > 1 || !equal(parts[0], catalog.database)))
    return;
  const candidates = catalog.objects.filter(
    (o) => equal(o.name, label) && (!schema || equal(o.schema, schema)),
  );
  const matches = candidates.filter(
    (o) => o.name === label && (!schema || o.schema === schema),
  );
  const exact = matches.length ? matches : candidates;
  return exact.length === 1
    ? exact[0]
    : exact.find((o) => equal(o.schema, postgres ? "public" : "dbo"));
}

function sources(tokens: Token[], catalog: AssistCatalog, from: number) {
  const refs: Reference[] = [];
  let inFrom = false;
  for (let i = 0; i < tokens.length; i++) {
    const { raw } = tokens[i];
    if (endTable.test(raw)) inFrom = false;
    if (!startTable.test(raw) && !(inFrom && raw === ",")) continue;
    inFrom = /^(FROM|JOIN|,)$/i.test(raw);
    const first = tokens[i + 1];
    if (!first || first.type === "Parens") continue;
    const path = [name(first)];
    let after = i + 2;
    while (tokens[after]?.raw === "." && tokens[after + 1]) {
      path.push(name(tokens[after + 1]));
      after += 2;
    }
    const obj = lookup(catalog, path);
    if (!obj) continue;
    if (/^as$/i.test(tokens[after]?.raw)) after++;
    const alias = tokens[after];
    refs.push({
      object: obj,
      alias:
        alias && alias.from !== from && tableAlias.test(alias.type)
          ? name(alias)
          : undefined,
    });
  }
  return refs;
}

// WHERE may use scalar functions, but not a bare aggregate like COUNT(*).
export function sqlFunctions(engine: Engine, includeAggregates = false) {
  const server = engine === "sqlserver";
  const postgres = engine === "postgresql";
  const functions: Record<string, string> = {
    COALESCE: "value, fallback",
    CONCAT: "a, b",
    UPPER: "text",
    LOWER: "text",
    ROUND: "value, digits",
    ...(server
      ? {
          GETDATE: "",
          LEN: "text",
          ISNULL: "value, fallback",
          DATEADD: "day, days, date",
        }
      : postgres
        ? {
            NOW: "",
            LENGTH: "text",
            DATE_TRUNC: "'day', timestamp",
            TO_CHAR: "value, format",
            JSONB_BUILD_OBJECT: "key, value",
          }
        : {
            NOW: "",
            LENGTH: "text",
            IFNULL: "value, fallback",
            DATE_FORMAT: "date, format",
          }),
  };
  if (includeAggregates)
    Object.assign(functions, {
      COUNT: "*",
      SUM: "column",
      AVG: "column",
      MAX: "column",
      MIN: "column",
      ...(server || postgres
        ? { STRING_AGG: "column, separator" }
        : { GROUP_CONCAT: "column" }),
    });
  return Object.entries(functions).map(([label, args]) => {
    const fields = args
      ? args
          .split(", ")
          .map((a) => "#{" + a + "}")
          .join(", ")
      : "";
    return snippetCompletion(label + "(" + fields + ")#{}", {
      label,
      type: "function",
      detail: "(" + args + ")",
      boost: 10,
    });
  });
}

function vocabulary(
  engine: Engine,
  keywords: Set<string>,
  types: string[],
  builtins: string[],
) {
  const server = engine === "sqlserver" || engine === "postgresql";
  const common = new Set(
    words(
      "SELECT FROM WHERE ORDER GROUP HAVING AND OR AS JOIN ON DISTINCT CASE WHEN THEN ELSE END BY",
    ),
  );
  const names = new Map<string, Completion>();
  for (const label of builtins)
    names.set(label, {
      label,
      type: server ? "function" : "variable",
      detail: server ? "내장 함수" : "내장 명령",
    });
  for (const label of types)
    names.set(label, { label, type: "type", detail: "자료형" });
  for (const label of keywords)
    names.set(label, {
      label,
      type: "keyword",
      detail: "예약어",
      boost: common.has(label) ? 8 : 0,
    });
  for (const fn of sqlFunctions(engine, true)) names.set(fn.label, fn);
  return [...names.values()];
}

function templates(server: boolean) {
  const select = server
    ? "SELECT TOP (#{2:100}) *\nFROM #{1:table_name};#{0}"
    : "SELECT *\nFROM #{1:table_name}\nLIMIT #{2:100};#{0}";
  return [
    snippetCompletion(select, {
      label: "SELECT … FROM",
      type: "snippet",
      detail: server ? "TOP · 100행 조회" : "LIMIT · 100행 조회",
      boost: 7,
    }),
    snippetCompletion(
      "SELECT #{field}, COUNT(*) AS total\nFROM #{table_name}\nGROUP BY #{field}\nORDER BY total DESC;#{}",
      {
        label: "SELECT … GROUP BY",
        type: "snippet",
        detail: "그룹별 건수",
        boost: 6,
      },
    ),
  ];
}

// CodeMirror also includes ID and PUBLIC in its keyword list. PostgreSQL
// accepts these ordinary identifiers in column and schema positions.
const postgresDialect = SQLDialect.define({
  ...PostgreSQL.spec,
  keywords: PostgreSQL.spec.keywords?.replace(/\b(?:id|public)\b/gi, ""),
});

export function sqlDialect(engine: Engine) {
  if (engine === "postgresql") return postgresDialect;
  if (engine === "sqlserver") return MSSQL;
  return engine === "mariadb" ? MariaSQL : MySQL;
}

export function sqlIdentifiers(engine: Engine) {
  const server = engine === "sqlserver";
  const postgres = engine === "postgresql";
  const dialect = sqlDialect(engine);
  const keywords = new Set([
    ...words(dialect.spec.keywords),
    "TRUE",
    "FALSE",
    "NULL",
  ]);
  const ident = (value: string, quote?: string) => {
    if (
      !quote &&
      /^[a-z_][a-z0-9_]*$/i.test(value) &&
      (!postgres || value === value.toLowerCase()) &&
      !keywords.has(value.toUpperCase())
    )
      return value;
    const open = quote || (server ? "[" : postgres ? '"' : "`");
    const close = open === "[" ? "]" : open;
    return open + value.replaceAll(close, close + close) + close;
  };

  return { server, dialect, keywords, ident };
}

export function sqlCursor(context: CompletionContext) {
  const tokens = scope(context);
  if (!tokens) return null;
  const { pos, state } = context;
  const token = tokens.find((t) => t.from < pos && pos <= t.to);
  const quote = token?.type === "QuotedIdentifier" ? token.raw[0] : undefined;
  const prefix = context.matchBefore(/[\p{L}\p{N}_$]*/u);
  const from = quote ? token!.from + 1 : (prefix?.from ?? pos);
  const before = tokens.filter((t) => t.to <= from && (!quote || t !== token));
  // Keep the matching text free of delimiters, but replace the whole
  // identifier, including a closing quote inserted by closeBrackets.
  const suffix = quote
    ? token!.raw.slice(pos - token!.from)
    : (state.sliceDoc(pos, pos + 256).match(/^[\p{L}\p{N}_$]*/u)?.[0] ?? "");
  const close = quote === "[" ? "]" : quote;
  // Closed identifiers can include spaces and escaped delimiters. In an
  // unterminated one, don't consume SQL following the partial name.
  const tail =
    variable.test(suffix) || (close && suffix.endsWith(close))
      ? suffix.length
      : 0;
  return { state, pos, before, from, quote, tail, tokens };
}

export function sqlOptions(
  { state, pos, from, quote, tail }: NonNullable<ReturnType<typeof sqlCursor>>,
  options: Completion[],
  validFor?: (text: string) => boolean,
) {
  const call = state.sliceDoc(pos + tail, pos + tail + 1) === "(";
  if (!quote && !tail && !call) return { from, options, validFor };
  const adjusted = options.map((item): Completion => ({
    ...item,
    apply(view, option, start, end) {
      const apply = call && item.type === "function" ? item.label : item.apply;
      const left = start - (quote ? 1 : 0);
      const right = end + tail;
      if (typeof apply === "function") return apply(view, option, left, right);
      view.dispatch({
        ...insertCompletionText(view.state, apply ?? item.label, left, right),
        annotations: pickedCompletion.of(option),
      });
    },
  }));
  return { from, options: adjusted, validFor };
}

export function sqlAssist(catalog: AssistCatalog): CompletionSource {
  const { server, dialect, keywords, ident } = sqlIdentifiers(catalog.engine);
  const hasSchema = server || catalog.engine === "postgresql";
  const vocabularyOptions = vocabulary(
    catalog.engine,
    keywords,
    words(dialect.spec.types),
    words(dialect.spec.builtin),
  );
  const snippets = templates(server);
  return async (context) => {
    const cursor = sqlCursor(context);
    if (!cursor) return null;
    const { state, pos, before, from, quote, tail } = cursor;
    const path: string[] = [];
    while (before.length >= 2 && before.at(-1)?.raw === ".") {
      before.pop();
      path.unshift(name(before.pop()!));
    }
    const prev = before.at(-1)?.raw ?? "";
    const table =
      startTable.test(prev) ||
      (prev === "," &&
        startTable.test(
          before.findLast((t) => startTable.test(t.raw) || endTable.test(t.raw))
            ?.raw ?? "",
        ));
    if (!context.explicit && !quote && from === pos && !path.length && !table)
      return null;

    const options: Completion[] = [];
    const add = (item: Completion, value: string) => {
      options.push({ ...item, apply: value });
    };
    const refs = sources(cursor.tokens, catalog, from);
    const matched =
      path.length === 1 &&
      refs.find((r) => equal(r.alias ?? r.object.name, path[0]));
    const schema = path.at(-1);
    const namespace =
      schema &&
      (hasSchema
        ? catalog.objects.some((o) => equal(o.schema, schema))
        : equal(catalog.database, schema));
    if (table || (namespace && !matched)) {
      if (
        path.length > (server ? 2 : 1) ||
        (path.length === 2 && !equal(path[0], catalog.database))
      )
        return null;
      const databaseOnly =
        server &&
        path.length === 1 &&
        equal(path[0], catalog.database) &&
        !namespace;
      if (!schema || databaseOnly) {
        const schemas = hasSchema
          ? new Set(catalog.objects.map((o) => o.schema))
          : [catalog.database];
        for (const s of schemas)
          if (s)
            add(
              {
                label: s,
                type: "namespace",
                detail: hasSchema ? "스키마" : "데이터베이스",
              },
              ident(s, quote),
            );
      }
      for (const obj of catalog.objects) {
        const owner = obj.schema || catalog.database;
        if (schema && !databaseOnly && !equal(owner, schema)) continue;
        const lead =
          hasSchema && obj.schema && (!schema || databaseOnly)
            ? ident(obj.schema, quote) + "."
            : "";
        add(
          {
            label: obj.name,
            type: "class",
            detail: (obj.kind === "view" ? "뷰" : "테이블") + " · " + owner,
            boost: 20,
          },
          lead + ident(obj.name, quote),
        );
      }
    } else {
      if (!path.length && !quote) {
        if (!before.length) {
          options.push(
            ...(from === pos
              ? snippets.map((s, i) => ({ ...s, boost: 25 - i }))
              : snippets),
          );
        }
        options.push(...vocabularyOptions);
        for (const ref of refs)
          if (ref.alias)
            add(
              {
                label: ref.alias,
                type: "variable",
                detail: "별칭 · " + ref.object.name,
                boost: 15,
              },
              ident(ref.alias),
            );
      }
      let selected = refs;
      if (path.length) {
        const target = matched ? matched.object : lookup(catalog, path);
        if (!target) return null;
        selected = [{ object: target }];
      }
      // Bound new metadata requests even for a huge pasted join. Dotted
      // references still resolve a single table regardless of position.
      const tables = Array.from(new Set(selected.map((r) => r.object)));
      // Typing the dot in "o." can turn a complete alias (no suggestions)
      // into a column request while metadata is in flight. Invalidate only
      // this completion context. The next one reuses the catalog promise.
      context.addEventListener("abort", () => {}, { onDocChange: true });
      const columns = await Promise.all(
        tables.map(
          (obj, i) =>
            catalog.cached(obj) ??
            (i < 6 ? catalog.columns(obj).catch(() => []) : []),
        ),
      );
      if (context.aborted) return null;
      for (const ref of selected) {
        const obj = ref.object;
        const lead =
          selected.length > 1 ? ident(ref.alias ?? obj.name, quote) + "." : "";
        for (const col of columns[tables.indexOf(obj)]) {
          add(
            {
              label: col.name,
              type: "property",
              boost: col.primary ? 25 : 20,
              detail: [col.kind, col.primary ? "PK" : "", ref.alias ?? obj.name]
                .filter(Boolean)
                .join(" · "),
            },
            lead + ident(col.name, quote),
          );
        }
      }
    }
    if (!options.length) return null;
    // Don't let Enter accept an unrelated match when the word is finished.
    const validFor = (text: string) =>
      variable.test(text) &&
      (context.explicit ||
        !!quote ||
        tail > 0 ||
        !options.some((o) => equal(o.label, text)));
    if (!validFor(state.sliceDoc(from, pos)) && !quote) return null;
    return sqlOptions(cursor, options, validFor);
  };
}

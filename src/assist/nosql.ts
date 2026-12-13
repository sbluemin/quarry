import {
  hasNextSnippetField,
  insertCompletionText,
  pickedCompletion,
  snippet,
  type Completion,
  type CompletionSource,
} from "@codemirror/autocomplete";
import type { Column } from "../core";
import type { AssistCatalog } from "./types";

// Match just the typed prefix. On acceptance also replace any quote pair
// CodeMirror inserted and the rest of the token if editing in the middle.
function replacement(quote: string, tail: string) {
  return (text: string, template = false): Completion["apply"] => {
    const expand = template && text.includes("${") ? snippet(text) : undefined;
    return (view, completion, from, to) => {
      from -= quote.length;
      to += tail.length;
      if (expand) return expand(view, completion, from, to);
      view.dispatch({
        ...insertCompletionText(view.state, text, from, to),
        annotations: pickedCompletion.of(completion),
      });
    };
  };
}

const mongoCommands = {
  find: ['"${}", "filter": {${}}, "limit": 100', "문서 조회"],
  aggregate: [
    '"${}", "pipeline": [{"$match": {${}}}, {"$limit": 100}]',
    "파이프라인 집계",
  ],
  count: ['"${}", "query": {${}}', "문서 수"],
  distinct: ['"${}", "key": "${}"', "필드의 고유 값"],
  listCollections: ["1", "컬렉션 목록"],
  listIndexes: ['"${}"', "인덱스 목록"],
  collStats: ['"${}"', "컬렉션 통계"],
  dbStats: ["1", "DB 통계"],
  ping: ["1", "연결 확인"],
};
const mongoOptions = new Map([
  ["find", "filter projection sort skip limit hint batchSize maxTimeMS"],
  ["aggregate", "pipeline cursor allowDiskUse hint maxTimeMS"],
  ["count", "query skip limit hint maxTimeMS"],
  ["distinct", "key query maxTimeMS"],
  ["listCollections", "filter nameOnly"],
]);
const mongoValues = new Map([
  ["filter", "{${}}"],
  ["projection", "{${}}"],
  ["sort", "{${}}"],
  ["query", "{${}}"],
  ["pipeline", "[{${}}]"],
  ["cursor", "{}"],
  ["key", '"${}"'],
  ["hint", '"${}"'],
  ["limit", "100"],
  ["skip", "0"],
  ["maxTimeMS", "30000"],
  ["batchSize", "100"],
  ["nameOnly", "true"],
  ["allowDiskUse", "true"],
  ["$match", "{${}}"],
  ["$project", "{${}}"],
  ["$sort", "{${}}"],
  ["$group", '{"_id": "$${}", "count": {"$sum": 1}}'],
  ["$limit", "100"],
  ["$skip", "0"],
  ["$count", '"count"'],
  ["$unwind", '"$${}"'],
  ["$addFields", "{${}}"],
  ["$in", "[${}]"],
  ["$nin", "[${}]"],
  ["$exists", "true"],
  ["$and", "[{${}}]"],
  ["$or", "[{${}}]"],
  ["$nor", "[{${}}]"],
  ["$elemMatch", "{${}}"],
  ["$not", "{${}}"],
  ["$regex", '"${}"'],
  ["$oid", '"${}"'],
  ["$date", '"${}"'],
  ["$numberLong", '"${}"'],
  ["$numberDecimal", '"${}"'],
]);

// A command may be missing the current key, its quotes, and all closing
// brackets. Track only the path up to the cursor; never reserialize values.
function mongoContext(text: string) {
  const path: string[] = [];
  const arrays: boolean[] = [];
  const keys = new Set<string>();
  let quote = "",
    prefix = "",
    collection = "",
    key = "";
  const tokens = /"(?:[^"\\]|\\.)*("|\\?$)|[{}\[\],:]|[^\s"{}\[\],:]+/g;
  for (const match of text.matchAll(tokens)) {
    const [token, end] = match;
    const last = match.index + token.length;
    if (token === "{" || token === "[") {
      // The objects inside an array inherit the property's context, e.g.
      // pipeline stages or the operands of $or.
      path.push(arrays.at(-1) ? path.at(-1)! : key);
      arrays.push(token === "[");
      key = "";
    } else if (token === "}" || token === "]") {
      key = path.pop() ?? "";
      arrays.pop();
    } else if (token === ",") {
      key = "";
    } else if (token === ":") {
      continue;
    } else if (end === '"') {
      let value: string;
      try {
        value = JSON.parse(token);
      } catch {
        return null;
      }
      if (!key) {
        key = value;
        if (path.length === 1) keys.add(key);
      } else if (path.length === 1 && keys.size === 1) collection = value;
    } else if (last === text.length) {
      quote = token.startsWith('"') ? '"' : "";
      prefix = token.slice(quote.length);
    }
  }
  return { path, keys, key, collection, quote, prefix, array: arrays.at(-1) };
}

export function mongoAssist(catalog: AssistCatalog): CompletionSource {
  return mongoSource(catalog);
}

export function mongoFilterAssist(columns: Column[]): CompletionSource {
  return mongoSource(columns);
}

function mongoSource(source: AssistCatalog | Column[]): CompletionSource {
  const filter = Array.isArray(source);
  return ({ state, pos, explicit }) => {
    if (pos > 65536) return null;
    const text = state.sliceDoc(0, pos);
    const ctx = mongoContext(text);
    if (!ctx) return null;
    const { path, keys, key, collection, quote, prefix, array } = ctx;
    const from = pos - prefix.length;
    const after = state.sliceDoc(pos, state.doc.lineAt(pos).to);
    const tail =
      after.match(quote ? /^(?:[^"\\]|\\.)*"/ : /^[\w$.]+/)?.[0] ?? "";
    const apply = replacement(quote, tail);
    const colon = /^\s*:/.test(after.slice(tail.length));
    const root = !filter && path.length < 2;
    const wrap = filter && !path.length;
    const [command] = keys;
    const parent = path.at(-1);
    const options: Completion[] = [];
    const before = text.slice(0, from - quote.length).trimEnd();
    if (!path.length) {
      if (before || (!explicit && !prefix && !quote)) return null;
      if (filter ? after.slice(tail.length).trim() : quote) return null;
    }
    if (path.length && !/[{\[,:]$/.test(before)) return null;
    if (array && (filter || parent !== "pipeline")) return null;
    if (filter && key) return null;

    if (root && !key && !command) {
      for (const [label, [value, detail]] of Object.entries(mongoCommands)) {
        const body = JSON.stringify(label) + (colon ? "" : ": " + value);
        options.push({
          label,
          detail,
          type: "snippet",
          boost: label === "find" ? 10 : 0,
          apply: apply(path.length ? body : "{" + body + "}", true),
        });
      }
    } else if (
      root &&
      /^(find|aggregate|count|distinct|listIndexes|collStats|insert|update|delete)$/.test(
        key,
      )
    ) {
      // Keep the collection placeholder's boundaries intact so the next
      // Tab still advances from the chosen collection to its filter.
      const inSnippet = quote && tail && hasNextSnippetField(state);
      const insert = inSnippet ? replacement("", tail.slice(0, -1)) : apply;
      for (const { name, kind } of source.objects)
        options.push({
          label: name,
          type: "class",
          detail: kind === "view" ? "뷰" : "컬렉션",
          apply: insert(
            inSnippet
              ? JSON.stringify(name).slice(1, -1)
              : JSON.stringify(name),
          ),
        });
    } else {
      const property = (labels: string, detail: string) => {
        for (const label of labels.split(" ")) {
          if (path.length < 2 && keys.has(label)) continue;
          const value = colon ? "" : ": " + (mongoValues.get(label) ?? "${}");
          const body = JSON.stringify(label) + value;
          options.push({
            label,
            type: "keyword",
            detail,
            apply: apply(array || wrap ? "{" + body + "}" : body, true),
          });
        }
      };
      const fields = (mode: "reference" | "key" | "value") => {
        const obj =
          !filter && source.objects.find((o) => o.name === collection);
        const columns = filter ? source : obj ? source.cached(obj) : [];
        // Keep the main list short. After a dot, suggest only that level.
        // Inside $elemMatch the field is relative to the matching array.
        const scope = path.flatMap((p, i) =>
          p === "$elemMatch" && i && path[i - 1] ? [path[i - 1]] : [],
        );
        const base = scope.length ? scope.join(".") + "." : "";
        const level = prefix.split(".").length;
        for (const { name: full, kind } of columns ?? []) {
          if (!full.startsWith(base)) continue;
          const name = full.slice(base.length);
          if (name.split(".").length !== level) continue;
          if (filter && path.length === 1 && keys.has(name)) continue;
          const label = mode === "reference" ? "$" + name : name;
          const value =
            mode !== "key" || colon
              ? ""
              : /^(sort|projection|\$sort|\$project)$/.test(parent ?? "")
                ? ": 1"
                : ": ";
          const body = JSON.stringify(label) + value;
          options.push({
            label,
            type: "property",
            detail: kind,
            boost: 5,
            // A bare field starts a filter object with the cursor at its
            // value. Literal field names must never become snippet syntax.
            apply: wrap
              ? apply("{" + body.replace(/[{}]/g, "\\$&") + "${}}", true)
              : apply(body),
          });
        }
      };
      const predicate = () => {
        fields("key");
        property("$and $or $nor", "논리 연산자");
      };
      const operators = () => {
        property(
          "$eq $ne $gt $gte $lt $lte $in $nin $exists $regex $not $elemMatch $size $type",
          "조건 연산자",
        );
        property("$oid $date $numberLong $numberDecimal", "Extended JSON");
      };
      if (filter) {
        if (path.length < 2 || /^\$(and|or|nor|elemMatch)$/.test(parent ?? ""))
          predicate();
        else operators();
      } else if (root) {
        const names = mongoOptions.get(command);
        if (!key && names) property(names, "명령 옵션");
        if (key === "key" && command === "distinct") fields("value");
      } else if (key && !array) {
        if (
          prefix.startsWith("$") &&
          command === "aggregate" &&
          !path.includes("$match")
        )
          fields("reference");
      } else if (parent === "pipeline") {
        property(
          "$match $project $group $sort $limit $skip $count $unwind $addFields",
          "집계 단계",
        );
      } else if (
        /^(filter|query|\$match|\$and|\$or|\$nor|\$elemMatch)$/.test(
          parent ?? "",
        )
      ) {
        predicate();
      } else if (
        /^(projection|sort|\$sort|\$project|\$group|\$addFields)$/.test(
          parent ?? "",
        )
      ) {
        fields("key");
      } else if (
        path.includes("filter") ||
        path.includes("query") ||
        path.includes("$match")
      ) {
        operators();
      } else if (command === "aggregate") {
        property(
          "$sum $avg $min $max $first $last $push $addToSet $size $ifNull",
          "집계 연산자",
        );
      }
    }
    return options.length ? { from, options } : null;
  };
}

// Signatures double as the menu's inline usage hints. Key arguments are
// offered only where the selected command accepts the loaded Redis type.
const redisSignatures = {
  server: {
    PING: "[메시지]",
    INFO: "[섹션]",
    DBSIZE: "키 수",
    TIME: "서버 시각",
    ROLE: "서버 역할",
    RANDOMKEY: "임의의 키",
    SCAN: "커서 [MATCH 패턴] [COUNT 개수] [TYPE 유형]",
    CLUSTER: "INFO | NODES | SLOTS | KEYSLOT 키",
    MEMORY: "USAGE 키 | STATS",
    SLOWLOG: "GET [개수] | LEN",
    XINFO: "STREAM 키 | GROUPS 키 | CONSUMERS 키 그룹",
  },
  key: {
    TYPE: "키",
    EXISTS: "키 [키 …]",
    TTL: "키 · 남은 초",
    PTTL: "키 · 남은 밀리초",
    EXPIRE: "키 초 [NX | XX | GT | LT]",
    PEXPIRE: "키 밀리초 [NX | XX | GT | LT]",
    PERSIST: "키",
    DEL: "키 [키 …]",
    UNLINK: "키 [키 …]",
    RENAME: "키 새이름",
  },
  string: {
    GET: "키",
    SET: "키 값 [NX | XX] [EX 초 | PX 밀리초]",
    MGET: "키 [키 …]",
    MSET: "키 값 [키 값 …]",
    INCR: "키",
    INCRBY: "키 증가량",
    DECR: "키",
    DECRBY: "키 감소량",
    STRLEN: "키",
    GETRANGE: "키 시작 끝",
    APPEND: "키 값",
    GETDEL: "키",
    SETEX: "키 초 값",
  },
  hash: {
    HGET: "키 필드",
    HGETALL: "키",
    HSET: "키 필드 값 [필드 값 …]",
    HDEL: "키 필드 [필드 …]",
    HMGET: "키 필드 [필드 …]",
    HLEN: "키",
    HSCAN: "키 커서 [MATCH 패턴] [COUNT 개수]",
    HKEYS: "키",
    HVALS: "키",
    HINCRBY: "키 필드 증가량",
    HEXISTS: "키 필드",
  },
  list: {
    LRANGE: "키 시작 끝",
    LLEN: "키",
    LPUSH: "키 값 [값 …]",
    RPUSH: "키 값 [값 …]",
    LPOP: "키 [개수]",
    RPOP: "키 [개수]",
    LINDEX: "키 위치",
    LSET: "키 위치 값",
    LREM: "키 개수 값",
    LTRIM: "키 시작 끝",
  },
  set: {
    SMEMBERS: "키",
    SCARD: "키",
    SISMEMBER: "키 멤버",
    SADD: "키 멤버 [멤버 …]",
    SREM: "키 멤버 [멤버 …]",
    SSCAN: "키 커서 [MATCH 패턴] [COUNT 개수]",
    SUNION: "키 [키 …]",
    SDIFF: "키 [키 …]",
    SINTER: "키 [키 …]",
  },
  zset: {
    ZADD: "키 [NX | XX] 점수 멤버 [점수 멤버 …]",
    ZREM: "키 멤버 [멤버 …]",
    ZCARD: "키",
    ZRANGE: "키 시작 끝 [BYSCORE] [REV] [WITHSCORES]",
    ZRANK: "키 멤버",
    ZREVRANK: "키 멤버",
    ZSCORE: "키 멤버",
    ZSCAN: "키 커서 [MATCH 패턴] [COUNT 개수]",
    ZCOUNT: "키 최소 최대",
    ZINCRBY: "키 증가량 멤버",
  },
  stream: {
    XRANGE: "키 시작 끝 [COUNT 개수]",
    XREVRANGE: "키 끝 시작 [COUNT 개수]",
    XLEN: "키",
    XADD: "키 ID 필드 값 [필드 값 …]",
    XDEL: "키 ID [ID …]",
  },
};

const commands = new Map(
  Object.entries(redisSignatures).flatMap(([kind, signatures]) =>
    Object.entries(signatures).map(
      ([label, detail]) =>
        [label, { kind, label, detail, type: "keyword" }] as const,
    ),
  ),
);

const subcommands = new Map([
  ["CLUSTER", "INFO NODES SLOTS SHARDS KEYSLOT MYID"],
  ["SLOWLOG", "GET LEN"],
  ["MEMORY", "USAGE STATS DOCTOR"],
  ["XINFO", "STREAM GROUPS CONSUMERS"],
  [
    "INFO",
    "ALL DEFAULT SERVER CLIENTS MEMORY PERSISTENCE STATS REPLICATION CPU CLUSTER KEYSPACE",
  ],
]);

// Also used by the syntax highlighter so option-looking keys and values
// don't turn into keywords, e.g. SET k EX PX 500.
export function redisOptions(
  command: string,
  args: readonly string[],
): string[] {
  const cmd = command.toUpperCase();
  const n = args.length;
  if (!n) return subcommands.get(cmd)?.split(" ") ?? [];
  if (/^P?EXPIRE$/.test(cmd) && n === 2) return ["NX", "XX", "GT", "LT"];
  if (/^X(REV)?RANGE$/.test(cmd) && n === 3) return ["COUNT"];
  if (/^[HSZ]?SCAN$/.test(cmd)) {
    const first = cmd === "SCAN" ? 1 : 2;
    if (n < first) return [];
    const opts = ["MATCH", "COUNT"];
    if (cmd === "SCAN") opts.push("TYPE");
    if (cmd === "HSCAN") opts.push("NOVALUES");
    for (let i = first; i < n; i++) {
      const opt = args[i].toUpperCase();
      if (!opts.includes(opt)) return [];
      opts.splice(opts.indexOf(opt), 1);
      if (opt !== "NOVALUES" && ++i === n) return [];
    }
    return opts;
  }
  if (cmd === "SET" && n >= 2) {
    const used = args.slice(2).map((a) => a.toUpperCase());
    const expiry = ["EX", "PX", "EXAT", "PXAT"];
    if (expiry.includes(used.at(-1) ?? "")) return [];
    return [
      ...(!used.some((o) => o === "NX" || o === "XX") ? ["NX", "XX"] : []),
      ...(!used.some((o) => expiry.includes(o) || o === "KEEPTTL")
        ? [...expiry, "KEEPTTL"]
        : []),
      ...(!used.includes("GET") ? ["GET"] : []),
    ];
  }
  if (cmd === "ZRANGE" && n >= 3) {
    const used = args.slice(3).map((a) => a.toUpperCase());
    const limit = used.indexOf("LIMIT");
    if (limit >= 0 && used.length - limit < 3) return [];
    const by = used.includes("BYSCORE") || used.includes("BYLEX");
    return [
      "REV",
      "WITHSCORES",
      ...(by ? ["LIMIT"] : ["BYSCORE", "BYLEX"]),
    ].filter((o) => !used.includes(o));
  }
  if (cmd === "ZADD" && n === 1) return ["NX", "XX", "GT", "LT", "CH", "INCR"];
  return [];
}

export function redisKeyType(command: string, args: readonly string[]) {
  const cmd = command.toUpperCase();
  const kind = commands.get(cmd)?.kind;
  if (kind === "server") {
    if (args.length !== 1) return;
    const sub = args[0].toUpperCase();
    if (cmd === "XINFO" && /^(GROUPS|STREAM|CONSUMERS)$/.test(sub))
      return "stream";
    if (
      (cmd === "CLUSTER" && sub === "KEYSLOT") ||
      (cmd === "MEMORY" && sub === "USAGE")
    )
      return "key";
  } else if (
    !args.length ||
    /^(MGET|EXISTS|DEL|UNLINK|SUNION|SDIFF|SINTER)$/.test(cmd) ||
    (cmd === "MSET" && args.length % 2 === 0)
  )
    return kind;
}

// Match the Rust Redis command parser (byte escapes, not JSON \u escapes).
function redisQuote(name: string) {
  return (
    '"' +
    name.replace(/["\\\x00-\x1f\x7f]/g, (c) =>
      c === '"' || c === "\\"
        ? "\\" + c
        : "\\x" + c.charCodeAt(0).toString(16).padStart(2, "0"),
    ) +
    '"'
  );
}

export function redisAssist(catalog: AssistCatalog): CompletionSource {
  const cluster = catalog.engine === "redisCluster";
  const available = [...commands.values()].filter(
    (c) => c.label !== (cluster ? "SCAN" : "CLUSTER"),
  );
  return ({ state, pos, explicit }) => {
    if (pos > 65536) return null;
    const text = state.sliceDoc(0, pos);
    if (/\n/.test(text.trimStart())) return null;
    const args =
      text.match(/"(?:[^"\\]|\\.)*("|\\?$)|'(?:[^'\\]|\\.)*('|\\?$)|\S+/g) ??
      [];
    const current = args.at(-1);
    const prefix = current && text.endsWith(current) ? args.pop()! : "";
    const after = state.sliceDoc(pos, state.doc.lineAt(pos).to);
    const quote = prefix.match(/^["']/)?.[0] ?? "";
    const from = pos - prefix.length + quote.length;
    const tail =
      after.match(
        quote === '"'
          ? /^(?:[^"\\]|\\.)*"/
          : quote
            ? /^(?:[^'\\]|\\.)*'/
            : /^\S+/,
      )?.[0] ?? "";
    const apply = replacement(quote, tail);
    const cmd = args.shift()?.toUpperCase();
    if (!cmd) {
      if (quote || (!explicit && !prefix)) return null;
      const options = tail
        ? available.map((o) => ({ ...o, apply: apply(o.label) }))
        : available;
      return { from, options, validFor: /^\w*$/ };
    }
    if (cmd === (cluster ? "SCAN" : "CLUSTER")) return null;
    const kind = redisKeyType(cmd, args);
    if (kind) {
      const options = catalog.objects
        .filter((o) => kind === "key" || o.kind === kind)
        .map((o) => ({
          label: o.name,
          detail: o.kind,
          type: "variable",
          apply: apply(redisQuote(o.name)),
        }));
      return options.length ? { from, options } : null;
    }
    if (quote) return null;
    const options = redisOptions(cmd, args).map((label) => ({
      label,
      type: "keyword",
      detail: cmd + " 옵션",
      apply: apply(label),
    }));
    return options.length ? { from, options } : null;
  };
}

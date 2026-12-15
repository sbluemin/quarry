// Raw database messages remain available for support and copying. Only replace
// text that can be positively identified; leave unfamiliar driver errors intact.
type Diagnostic = {
  summary: string;
  identifier?: string;
  line?: number;
  jsonColumn?: number;
  pgPosition?: number;
  pgColumn?: boolean;
  trailingComma?: boolean;
  duplicateField?: string;
};

export function diagnostic(raw: string): Diagnostic {
  // An index name is not a field name. Use the key the server identifies
  // explicitly, never infer a field from a custom or compound index name.
  const mongo =
    /\bE11000 duplicate key error collection: [^\n]+? index: (.{1,256}?) dup key:\s*\{\s*([^:,\n{}]+):/i.exec(
      raw,
    );
  if (mongo) {
    const duplicateField = mongo[2].trim();
    if (mongo[1] === "_id_" && duplicateField === "_id")
      return {
        summary:
          "이미 사용 중인 _id입니다. 다른 값으로 바꾸거나 _id 필드를 빼세요.",
        duplicateField,
      };
    return {
      summary:
        "이미 사용 중인 키입니다 · " + mongo[1] + " · 중복된 값을 바꿔 주세요.",
      duplicateField,
    };
  }
  const json =
    /JSON 문법을 확인하세요\.?: (.+?) at line (\d+) column (\d+)/i.exec(raw);
  if (json) {
    const trailingComma = json[1] === "trailing comma";
    return {
      summary: trailingComma
        ? "마지막 항목 뒤의 쉼표를 지워 주세요."
        : "JSON 문법을 확인하세요.",
      line: Number(json[2]),
      jsonColumn: Number(json[3]),
      trailingComma,
    };
  }
  const pg = /^PostgreSQL (\w{5}) · ([^\n]+)(?:\nPosition: (\d+))?/.exec(raw);
  if (pg) {
    const labels: Record<string, string> = {
      "23505": "이미 사용 중인 키입니다",
      "23502": "필수 값이 비어 있습니다",
      "23503": "외래 키 제약 조건을 확인하세요",
      "42703": "존재하지 않는 열입니다",
      "42P01": "객체를 찾을 수 없습니다",
      "42601": "SQL 문법을 확인하세요",
    };
    const label = labels[pg[1]];
    const name =
      /^column (.+?) does not exist$/
        .exec(pg[2])?.[1]
        ?.replace(/^"([^"]+)"$/, "$1") ?? /"([^"]+)"/.exec(pg[2])?.[1];
    return {
      summary: label ? label + (name ? " · " + name : ".") : pg[2],
      pgPosition: Number(pg[3]) || undefined,
      pgColumn: pg[1] === "42703",
    };
  }
  const mysql = /ERROR \d+ \(\w+\): (.+)/i.exec(raw);
  const server =
    /^Token error: '(.+)' on server .*? executing .*?on line (\d+)/is.exec(raw);
  if (!mysql && !server) return { summary: raw };
  // Some MySQL errors wrap a second copy of the message in a backtick.
  const message = (mysql?.[1] ?? server![1]).split(
    /['`]?:\s*ERROR \d+ \(\w+\):/i,
  )[0];
  const line =
    Number(server?.[2] ?? / at line (\d+)\b/i.exec(message)?.[1]) || undefined;
  const duplicate =
    /^Duplicate entry .* for key '([^']+)'/is.exec(message) ??
    /^(?:Violation of (?:UNIQUE KEY|PRIMARY KEY) constraint|Cannot insert duplicate key row .*? with unique index) '([^']+)'/is.exec(
      message,
    );
  if (duplicate)
    return { summary: "이미 사용 중인 키입니다 · " + duplicate[1], line };
  const column = /^(?:Unknown column|Invalid column name) '([^']+)'/i.exec(
    message,
  );
  if (column)
    return {
      summary: "존재하지 않는 열입니다 · " + column[1],
      identifier: column[1],
      line,
    };
  const table =
    /^(?:Table '([^']+)' doesn't exist|Invalid object name '([^']+)')/i.exec(
      message,
    );
  if (table) {
    const identifier = table[1] ?? table[2];
    return {
      summary: "객체를 찾을 수 없습니다 · " + identifier,
      identifier,
      line,
    };
  }
  if (/syntax/i.test(message)) {
    const near = /near '([^']*)'/i.exec(message)?.[1]?.trim().slice(0, 80);
    return {
      summary: "SQL 문법을 확인하세요." + (near ? " · " + near : ""),
      identifier: near,
      line,
    };
  }
  return { summary: message, line };
}

export type FailedQuery = { source: string; query: string; from?: number };

// CodeMirror indexes UTF-16. serde_json columns count bytes from the start
// of the line, including any multibyte characters before the offending token.
function jsonOffset(text: string, column: number) {
  let bytes = 0,
    index = 0;
  for (const character of text) {
    const n = character.codePointAt(0)!;
    bytes += n < 128 ? 1 : n < 2048 ? 2 : n < 65536 ? 3 : 4;
    if (bytes >= column) break;
    index += character.length;
  }
  return index;
}

export function errorRange(raw: string, failed: FailedQuery, current: string) {
  const { source, query, from = 0 } = failed;
  // Edits during a request must not move the user's cursor when it returns.
  if (current !== source || !query || !source.startsWith(query, from)) return;
  const { identifier, line, jsonColumn, trailingComma, pgPosition, pgColumn } =
    diagnostic(raw);
  if (pgPosition) {
    // PostgreSQL offsets are 1-based Unicode characters in the submitted
    // statement. Avoid counting an emoji as two or choosing an earlier match.
    let offset = 0,
      n = 1;
    for (const ch of query) {
      if (n === pgPosition) break;
      offset += ch.length;
      n++;
    }
    if (n !== pgPosition) return;
    // 42703 points to the start of a column reference, including its
    // qualifier. For a missing relation (42P01), keep the first identifier.
    const part = /"(?:[^"]|"")*"|[\p{L}\p{M}\p{N}_$]+/uy;
    const dot = /\s*\.\s*/y;
    part.lastIndex = offset;
    let token = part.exec(query)?.[0];
    if (!token) return { anchor: from + offset };
    while (pgColumn) {
      dot.lastIndex = part.lastIndex;
      if (!dot.test(query)) break;
      part.lastIndex = dot.lastIndex;
      const next = part.exec(query)?.[0];
      if (!next) break;
      offset = dot.lastIndex;
      token = next;
    }
    const inset = token.startsWith('"') ? 1 : 0;
    return {
      anchor: from + offset + inset,
      head: from + offset + token.length - inset,
    };
  }
  let start = 0;
  if (line) {
    for (let i = 1; i < line; i++) {
      const next = query.indexOf("\n", start);
      if (next === -1) {
        // The database can report an absolute line for a one-line grid filter.
        if (!identifier) return;
        start = 0;
        break;
      }
      start = next + 1;
    }
  }
  const end = line ? query.indexOf("\n", start) : -1;
  const segment = query.slice(start, end < 0 ? undefined : end);
  if (jsonColumn) {
    const position = start + jsonOffset(segment, jsonColumn);
    const comma = trailingComma && query.slice(0, position).trimEnd();
    const index = comma && comma.endsWith(",") ? comma.length - 1 : position;
    return {
      anchor: from + index,
      head:
        from +
        index +
        (query.codePointAt(index)! > 65535 ? 2 : index < query.length ? 1 : 0),
    };
  }
  if (identifier) {
    const name = identifier.split(".").at(-1)!;
    const normalized = segment
      .replace(/'[^']*'|--[^\n]*/g, (part) => " ".repeat(part.length))
      .toLowerCase();
    const word = /[\p{L}\p{M}\p{N}$_]/u;
    for (const token of new Set([identifier, name])) {
      if (!token) continue;
      const lower = token.toLowerCase();
      for (
        let index = normalized.indexOf(lower);
        index >= 0;
        index = normalized.indexOf(lower, index + lower.length)
      ) {
        if (
          word.test(segment[index - 1] ?? "") ||
          word.test(segment[index + token.length] ?? "")
        )
          continue;
        if (segment.slice(index, index + token.length).toLowerCase() !== lower)
          continue;
        const anchor = from + start + index;
        return { anchor, head: anchor + token.length };
      }
    }
  }
  if (line)
    return {
      anchor: from + start + segment.length - segment.trimStart().length,
    };
}

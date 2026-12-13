// Re-indent only whitespace. Re-serializing via JS would round large integers,
// change the spelling of doubles and potentially reorder MongoDB command keys.
export function formatJson(raw: string) {
  try {
    JSON.parse(raw);
  } catch {
    throw new Error("JSON 문법을 확인해 주세요.");
  }
  let depth = 0;
  const newline = () => "\n" + "  ".repeat(depth);
  const tokens =
    raw.match(
      /"(?:\\.|[^"\\])*"|\{\s*\}|\[\s*\]|[{}\[\],:]|[^\s{}\[\],:"]+/g,
    ) ?? [];
  return tokens
    .map((t) => {
      if (t === "{" || t === "[") {
        if (++depth > 128) throw new Error("JSON 중첩이 너무 깊습니다.");
        return t + newline();
      }
      if (t === "}" || t === "]") {
        depth--;
        return newline() + t;
      }
      if (t === ",") return "," + newline();
      if (t === ":") return ": ";
      return t.startsWith('"') ? t : t.replace(/\s/g, "");
    })
    .join("");
}

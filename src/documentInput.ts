import { jsonLanguage } from "@codemirror/lang-json";
import type { Doc } from "./core";

export class DocumentIssue extends Error {
  readonly range: { anchor: number; head: number };
  constructor(text: string, from: number, to: number, message: string) {
    super(text.slice(0, from).split("\n").length + "행 · " + message);
    this.range = { anchor: from, head: to };
  }
}

// Inspect the source before decoding. JSON.parse alone silently keeps only
// the last occurrence, including names spelt with different Unicode escapes.
export function parseDocument(source: string): Doc {
  const stack: Set<string>[] = [];
  const tree = jsonLanguage.parser.parse(source);
  tree.iterate({
    enter({ name, type, from, to }) {
      if (type.isError) {
        const last = source.slice(0, from).trimEnd();
        if (last.endsWith(",") && /[}\]]/.test(source[from] ?? ""))
          throw new DocumentIssue(
            source,
            last.length - 1,
            last.length,
            "마지막 항목 뒤의 쉼표를 지워 주세요.",
          );
        throw new DocumentIssue(
          source,
          from,
          Math.min(source.length, Math.max(to, from + 1)),
          "JSON 문법을 확인하세요.",
        );
      }
      if (name === "Object") stack.push(new Set());
      if (name === "PropertyName") {
        const key: string = JSON.parse(source.slice(from, to));
        const names = stack.at(-1)!;
        if (names.has(key))
          throw new DocumentIssue(
            source,
            from,
            to,
            "같은 객체에 " + JSON.stringify(key) + " 필드가 두 번 있습니다.",
          );
        names.add(key);
      }
      if (name === "Number") {
        const n = Number(source.slice(from, to));
        if (
          !Number.isFinite(n) ||
          (Number.isInteger(n) && !Number.isSafeInteger(n))
        )
          throw new DocumentIssue(
            source,
            from,
            to,
            "큰 정수는 $numberLong, 고정 소수점은 $numberDecimal 형식으로 입력하세요.",
          );
      }
    },
    leave({ name }) {
      if (name === "Object") stack.pop();
    },
  });
  const doc: unknown = JSON.parse(source);
  if (doc === null || Array.isArray(doc) || typeof doc !== "object")
    throw new DocumentIssue(
      source,
      0,
      source.length,
      "JSON 객체 하나를 입력하세요.",
    );
  return doc as Doc;
}

export function documentPosition(
  source: string,
  name?: string,
  select = false,
) {
  if (name == null) return;
  const object = jsonLanguage.parser.parse(source).topNode.firstChild;
  if (object?.name !== "Object") return;
  for (const property of object.getChildren("Property")) {
    const key = property.firstChild,
      value = property.lastChild;
    if (key && value && JSON.parse(source.slice(key.from, key.to)) === name) {
      if (!select) return { anchor: value.from };
      // Let a user type the replacement directly, keeping quotes and the
      // standard ObjectId wrapper in a long, otherwise valid draft.
      const oid = value.getChild("Property");
      const text =
        value.name === "Object" &&
        oid?.firstChild &&
        source.slice(oid.firstChild.from, oid.firstChild.to) === '"$oid"'
          ? oid.lastChild
          : value;
      return text?.name === "String"
        ? { anchor: text.from + 1, head: text.to - 1 }
        : { anchor: value.from, head: value.to };
    }
  }
}

import type { Completion, CompletionSource } from "@codemirror/autocomplete";
import type { Column, Engine } from "../core";
import { sqlCursor, sqlFunctions, sqlIdentifiers, sqlOptions } from "./sql";

const commonPredicates = [
  "=",
  "<>",
  ">",
  ">=",
  "<",
  "<=",
  "IS NULL",
  "IS NOT NULL",
  "IN",
  "BETWEEN",
  "LIKE",
  "NOT IN",
  "NOT BETWEEN",
  "NOT LIKE",
];
const commonNegative = ["IN", "BETWEEN", "LIKE"];
const conjunctions = ["AND", "OR"];
const descriptions: Record<string, string> = {
  "=": "같음",
  "<>": "같지 않음",
  ">": "초과",
  ">=": "이상",
  "<": "미만",
  "<=": "이하",
  "IS NULL": "값이 없는 행",
  "IS NOT NULL": "값이 있는 행",
  IN: "목록에 포함",
  "NOT IN": "목록에서 제외",
  BETWEEN: "범위 안",
  "NOT BETWEEN": "범위 밖",
  LIKE: "패턴과 일치",
  ILIKE: "대소문자 구분 없이 일치",
  "NOT ILIKE": "대소문자 구분 없이 불일치",
  "NOT LIKE": "패턴과 불일치",
  AND: "두 조건 모두 충족",
  OR: "한 조건 이상 충족",
};
const isValue = /^(I?LIKE|BETWEEN|IN)$/;
const beginsCondition = /^(AND|OR|\()$/;

// The table is implicit in a filter. Use only the columns already available
// in the grid, even for explicit assist, and never ask for other tables.
export function whereAssist(
  engine: Engine,
  columns: Column[],
): CompletionSource {
  const { ident } = sqlIdentifiers(engine);
  const postgres = engine === "postgresql";
  const predicates = postgres
    ? [...commonPredicates, "ILIKE", "NOT ILIKE"]
    : commonPredicates;
  const negative = postgres ? [...commonNegative, "ILIKE"] : commonNegative;
  const fields = (quote?: string) =>
    columns.map((column): Completion => ({
      label: column.name,
      type: "property",
      detail: [column.kind, column.primary ? "PK" : ""]
        .filter(Boolean)
        .join(" · "),
      boost: column.primary ? 25 : 20,
      apply: ident(column.name, quote),
    }));
  const names = fields();
  const expressions = names.concat(sqlFunctions(engine));

  return (context) => {
    const cursor = sqlCursor(context);
    if (!cursor) return null;
    const { before, state, from, pos, quote, tail } = cursor;
    if (quote) return sqlOptions(cursor, fields(quote));
    const prefix = state.sliceDoc(from, pos).toUpperCase();
    const last = before.at(-1);
    const prev = last?.raw.toUpperCase() ?? "";
    const prior = before.at(-2);
    const left = prior?.raw.toUpperCase() ?? "";

    // A complete IS or NOT changes what is expected next. Keep the user's
    // spelling and insert a separator only if they haven't typed one yet.
    const afterWord = !tail && (prefix === "IS" || prefix === "NOT");
    const keywords = (labels: string[], lead = "", append = false) => {
      if (!append && !tail && labels.includes(prefix)) return null;
      const options = labels.map((label, i) => ({
        label,
        type: "keyword",
        detail:
          left === "BETWEEN" && label === "AND"
            ? "범위의 상한"
            : descriptions[lead + label],
        boost: 15 - i,
        apply: append ? " " + label : label,
      }));
      return append ? { from: pos, options } : sqlOptions(cursor, options);
    };
    if (prev === "IS" && afterWord && prefix === "NOT")
      return keywords(["NULL"], "IS NOT ", true);
    if (left === "IS" && prev === "NOT") return keywords(["NULL"], "IS NOT ");
    if (prev === "IS") return keywords(["NULL", "NOT NULL"], "IS ");
    if (prev === "NOT" && left && !beginsCondition.test(left))
      return keywords(negative, "NOT ");

    const value =
      last?.type === "Operator" || isValue.test(prev) || prev === ",";
    if (
      !prev ||
      value ||
      beginsCondition.test(prev) ||
      prev === "." ||
      prev === "NOT"
    ) {
      if (
        !context.explicit &&
        !tail &&
        ((!prefix && (!prev || value)) ||
          names.some((item) => item.label.toUpperCase() === prefix))
      )
        return null;
      return sqlOptions(cursor, prefix && prev !== "." ? expressions : names);
    }
    if (left === "BETWEEN") return keywords(["AND"]);
    const complete =
      prior?.type === "Operator" ||
      isValue.test(left) ||
      /^(NULL|TRUE|FALSE|\))$/.test(prev) ||
      (last?.type === "Parens" &&
        !/^(Identifier|Builtin)$/.test(prior?.type ?? "")) ||
      (left === "AND" && before.at(-4)?.raw.toUpperCase() === "BETWEEN");
    if (complete) {
      if (!context.explicit && !prefix) return null;
      return keywords(conjunctions);
    }
    if (afterWord)
      return keywords(
        prefix === "IS" ? ["NULL", "NOT NULL"] : negative,
        prefix + " ",
        true,
      );
    return keywords(predicates);
  };
}

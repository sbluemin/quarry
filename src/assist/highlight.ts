import { json } from "@codemirror/lang-json";
import { MariaSQL, MSSQL, MySQL, sql } from "@codemirror/lang-sql";
import {
  HighlightStyle,
  StreamLanguage,
  syntaxHighlighting,
  syntaxTree,
} from "@codemirror/language";
import {
  Facet,
  RangeSetBuilder,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import { Decoration, type EditorView, ViewPlugin } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { type Engine, redis } from "../core";
import { redisKeyType, redisOptions } from "./nosql";
import "./highlight.css";

const literals = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.comment, class: "query-comment" },
    { tag: [tags.number, tags.bool, tags.null], class: "query-number" },
    { tag: tags.operator, class: "query-operator" },
    { tag: tags.punctuation, class: "query-punctuation" },
    { tag: tags.typeName, class: "query-type" },
    { tag: tags.special(tags.name), class: "query-alias" },
  ]),
);

// SQL dialects can classify COUNT as a keyword, a builtin or a plain
// identifier. Look at its siblings in the parsed statement, never the raw
// SQL around a match, so quoted literals and comments remain intact.
type Node = ReturnType<typeof syntaxTree>["topNode"];
function adjacent(node: Node, direction: "prevSibling" | "nextSibling") {
  let sibling = node[direction];
  while (sibling?.name.endsWith("Comment")) sibling = sibling[direction];
  return sibling;
}

const tableClause =
  /^(FROM|JOIN|UPDATE|INTO|TABLE|VIEW|REFERENCES|DESCRIBE|TRUNCATE)$/i;
const beforeGroup =
  /^(SELECT|FROM|WHERE|AND|OR|NOT|EXISTS|IN|AS|ON|BY|TOP|DISTINCT|ALL|ANY|VALUES|USING|OVER|HAVING|WHEN|THEN|ELSE|UNION|JOIN|WITH|SET)$/i;
function sqlName(state: EditorState, node: Node) {
  const parent = node.parent;
  const ref = parent?.name === "CompositeIdentifier" ? parent : node;
  const word = (n: Node | null) =>
    n && n.to - n.from <= 16 ? state.sliceDoc(n.from, n.to) : "";
  const prev = adjacent(ref, "prevSibling");
  const before = word(prev);
  const keyword = node.name === "Keyword";
  if (ref !== node && node.nextSibling?.name === ".") return "alias";
  if (tableClause.test(before) && !keyword) return "table";
  if (
    adjacent(ref, "nextSibling")?.name === "Parens" &&
    !(keyword && beforeGroup.test(word(node)))
  )
    return "function";
  if (keyword) return "keyword";
  if (
    /^AS$/i.test(before) ||
    (prev && tableClause.test(word(adjacent(prev, "prevSibling"))))
  )
    return "alias";
  return "name";
}

const documentFilter = Facet.define<boolean, boolean>({
  combine: (values) => values.includes(true),
});

function mongoProperty(state: EditorState, node: Node) {
  if (state.sliceDoc(node.from + 1, node.from + 2) === "$") return "operator";
  const pair = node.parent;
  if (!state.facet(documentFilter) && pair?.parent?.parent?.name === "JsonText")
    return pair.prevSibling?.name === "{" ? "keyword" : "option";
  return "name";
}

const marks = new Map<string, Decoration>();
export function contextualMarks(
  state: EditorState,
  visible: EditorView["visibleRanges"],
) {
  const tree = syntaxTree(state);
  const builder = new RangeSetBuilder<Decoration>();
  for (const { from, to } of visible) {
    tree.iterate({
      from,
      to,
      enter(n) {
        if (n.to <= from || n.from >= to || n.from === n.to) return;
        let kind: string;
        switch (n.name) {
          case "Identifier":
          case "QuotedIdentifier":
          case "Keyword":
          case "Builtin":
            kind = sqlName(state, n.node);
            break;
          case "String":
          case "Bytes":
            kind = "string";
            break;
          case "PropertyName":
            kind = mongoProperty(state, n.node);
            break;
          default:
            return;
        }
        if (!marks.has(kind))
          marks.set(kind, Decoration.mark({ class: "query-" + kind }));
        builder.add(
          Math.max(from, n.from),
          Math.min(to, n.to),
          marks.get(kind)!,
        );
      },
    });
  }
  return builder.finish();
}

const contextual = ViewPlugin.define(
  (view) => ({
    decorations: contextualMarks(view.state, view.visibleRanges),
    update(update) {
      if (
        update.viewportChanged ||
        update.docChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state)
      )
        this.decorations = contextualMarks(
          update.state,
          update.view.visibleRanges,
        );
    },
  }),
  { decorations: (plugin) => plugin.decorations },
);

const redisStyle = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.keyword, class: "query-keyword" },
    { tag: tags.variableName, class: "query-key" },
    { tag: tags.propertyName, class: "query-name" },
    { tag: tags.modifier, class: "query-option" },
    { tag: tags.string, class: "query-string" },
  ]),
);

export const redisLanguage = StreamLanguage.define({
  startState: () => ({ command: "", args: [] as string[] }),
  token(stream, state) {
    if (stream.sol()) {
      state.command = "";
      state.args = [];
    }
    if (stream.eatSpace()) return null;
    const quoted = stream.match(/^"(?:\\.|[^"\\])*"?|^'(?:\\.|[^'\\])*'?/);
    if (!quoted) stream.eatWhile(/\S/);
    const token = stream.current();
    if (!state.command) {
      state.command = token.toUpperCase();
      return "keyword";
    }
    const { command, args } = state;
    const key = redisKeyType(command, args);
    // Do not repeatedly scan long bulk commands for optional modifiers.
    const option =
      !quoted &&
      !key &&
      args.length < 64 &&
      redisOptions(command, args).includes(token.toUpperCase());
    args.push(token);
    if (key) return "variableName";
    if (quoted) return "string";
    if (option) return "modifier";
    if (/^[+-]?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(token)) return "number";
    return "propertyName";
  },
});

export function languageFor(engine: Engine) {
  if (redis(engine)) return redisLanguage;
  if (engine === "mongodb") return json();
  return sql({
    dialect:
      engine === "sqlserver" ? MSSQL : engine === "mariadb" ? MariaSQL : MySQL,
  });
}

export function queryHighlight(engine: Engine, filter = false): Extension {
  return [
    literals,
    redis(engine) ? redisStyle : contextual,
    engine === "mongodb" && filter ? documentFilter.of(true) : [],
  ];
}

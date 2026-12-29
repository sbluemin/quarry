import { ensureSyntaxTree } from "@codemirror/language";
import type { ChangeDesc, EditorState, Text } from "@codemirror/state";

// Use dialect tokens, never split raw SQL on ';'. Whitespace and a comment
// at the end of a statement's line belong to that statement. A separate
// heading or blank line introduces the next statement, unless this is EOF.
export function statementRange(
  state: EditorState,
  tree = ensureSyntaxTree(state, state.doc.length, 40),
) {
  if (!tree) return;
  const { from: at } = state.selection.main;
  // Cursor movement also previews this range. Look at adjacent syntax nodes
  // without walking through every statement from the start of the script.
  const root = tree.topNode;
  function adjacent(
    node: typeof root | null,
    dir: "nextSibling" | "prevSibling",
  ) {
    for (; node; node = node[dir]) {
      if (
        node.name === "Statement" &&
        node.to > node.from &&
        !(
          node.to === node.from + 1 &&
          state.sliceDoc(node.from, node.to) === ";"
        )
      )
        return { anchor: node.from, head: node.to };
    }
  }
  const next = adjacent(root.childAfter(at), "nextSibling");
  if (next && next.anchor <= at) return next;
  const previous = adjacent(root.childBefore(at), "prevSibling");
  if (!next || previous?.head === at) return previous;
  const line = state.doc.lineAt(at);
  return previous && previous.head >= line.from && next.anchor > line.to
    ? previous
    : next;
}

// Selecting a statement can suggest a nearby one. Running it must never
// silently cross a blank line, a comment heading or a multi-statement range.
export function executableRange(
  state: EditorState,
  tree?: NonNullable<ReturnType<typeof ensureSyntaxTree>>,
) {
  const range = statementRange(state, tree);
  if (!range || state.selection.ranges.length !== 1) return;
  const { from, to, empty } = state.selection.main;
  const first = state.doc.lineAt(range.anchor);
  const last = state.doc.lineAt(range.head);
  if (from < first.from || to > last.to) return;
  if (!empty && (from < range.anchor || to > range.head)) return;
  return range;
}

export function statementAtCursor(state: EditorState) {
  const range = executableRange(state);
  if (!range) return;
  return {
    query: state.sliceDoc(range.anchor, range.head),
    ...sourceLocation(state.doc, range.anchor, range.head),
  };
}

export type SourceLocation = { from: number; lines: string };
export function sourceLocation(
  doc: Text,
  from: number,
  to: number,
): SourceLocation {
  const first = doc.lineAt(from).number;
  const last = doc.lineAt(Math.max(from, to - 1)).number;
  return { from, lines: first === last ? String(first) : first + "–" + last };
}
// Follow the actual execution through surrounding edits, never a text search:
// a second, identical SELECT in the document is a different source location.
export function moveLocation(
  point: SourceLocation,
  query: string,
  changes: ChangeDesc,
  doc: Text,
) {
  const end = point.from + query.length;
  if (end > changes.length) return;
  const from = changes.mapPos(point.from, 1),
    to = changes.mapPos(end, -1);
  if (
    to - from !== query.length ||
    (changes.touchesRange(point.from, end) &&
      doc.sliceString(from, to) !== query)
  )
    return;
  return sourceLocation(doc, from, to);
}

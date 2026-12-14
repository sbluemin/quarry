import { ensureSyntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";

// Use dialect tokens, never split raw SQL on ';'. Whitespace and a comment
// at the end of a statement's line belong to that statement. A separate
// heading or blank line introduces the next statement, unless this is EOF.
export function statementRange(state: EditorState) {
  const tree = ensureSyntaxTree(state, state.doc.length, 40);
  if (!tree) return;
  const { from: at } = state.selection.main;
  const line = state.doc.lineAt(at);
  let previous: { anchor: number; head: number } | undefined;
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (node.name !== "Statement") continue;
    if (node.to === node.from + 1 && state.sliceDoc(node.from, node.to) === ";")
      continue;
    const range = { anchor: node.from, head: node.to };
    if (node.from > at) {
      if (
        previous &&
        (previous.head === at ||
          (previous.head >= line.from && node.from > line.to))
      )
        return previous;
      return range;
    }
    if (node.to > at) return range;
    previous = range;
  }
  return previous;
}

// Selecting a statement can suggest a nearby one. Running it must never
// silently cross a blank line, a comment heading or a multi-statement range.
export function statementAtCursor(state: EditorState) {
  const range = statementRange(state);
  if (!range || state.selection.ranges.length !== 1) return;
  const { from, to, empty } = state.selection.main;
  const first = state.doc.lineAt(range.anchor);
  const last = state.doc.lineAt(range.head);
  if (from < first.from || to > last.to) return;
  if (!empty && (from < range.anchor || to > range.head)) return;
  return {
    query: state.sliceDoc(range.anchor, range.head),
    from: range.anchor,
    lines:
      first.number === last.number
        ? String(first.number)
        : first.number + "–" + last.number,
  };
}

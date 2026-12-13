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

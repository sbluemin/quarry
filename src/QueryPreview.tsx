import { memo, type ReactNode } from "react";
import { EditorState } from "@codemirror/state";
import { ensureSyntaxTree, highlightingFor } from "@codemirror/language";
import { getStyleTags } from "@lezer/highlight";
import {
  contextualMarks,
  languageFor,
  queryHighlight,
} from "./assist/highlight";
import { redis, type Engine } from "./core";

// Dialogs display the exact request, including comments and whitespace.
// Keep large scripts plain so that review never waits on a second editor.
function highlighted(engine: Engine, text: string, filter: boolean) {
  if (text.length > 16_384 || text.includes("\r")) return text;
  const state = EditorState.create({
    doc: text,
    extensions: [languageFor(engine), queryHighlight(engine, filter)],
  });
  const tree = ensureSyntaxTree(state, text.length, 30);
  if (!tree) return text;
  const context = new Map<number, string>();
  if (!redis(engine)) {
    contextualMarks(state, [{ from: 0, to: text.length }]).between(
      0,
      text.length,
      (from, _, mark) => {
        context.set(from, mark.spec.class);
      },
    );
  }
  const nodes: ReactNode[] = [];
  let at = 0;
  tree.iterate({
    enter(node) {
      if (node.node.firstChild || node.from === node.to || node.from < at)
        return;
      const style =
        context.get(node.from) ??
        highlightingFor(state, getStyleTags(node)?.tags ?? []);
      if (!style) return;
      if (node.from > at) nodes.push(text.slice(at, node.from));
      nodes.push(
        <span key={node.from} className={style}>
          {text.slice(node.from, node.to)}
        </span>,
      );
      at = node.to;
    },
  });
  nodes.push(text.slice(at));
  return nodes;
}

export const QueryPreview = memo(function QueryPreview({
  engine,
  text,
  filter = false,
  inline = false,
}: {
  engine: Engine;
  text: string;
  filter?: boolean;
  inline?: boolean;
}) {
  if (inline)
    return (
      <code className="query-preview ell" data-engine={engine}>
        {highlighted(engine, text, filter)}
      </code>
    );
  return (
    <pre className="query-preview" data-engine={engine} tabIndex={0}>
      {highlighted(engine, text, filter)}
    </pre>
  );
});

import {
  useImperativeHandle,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { basicSetup } from "codemirror";
import {
  acceptCompletion,
  closeCompletion,
  startCompletion,
  completionStatus,
  nextSnippetField,
  prevSnippetField,
} from "@codemirror/autocomplete";
import { indentWithTab } from "@codemirror/commands";
import { json } from "@codemirror/lang-json";
import { MariaSQL, MSSQL, MySQL, sql } from "@codemirror/lang-sql";
import { ensureSyntaxTree } from "@codemirror/language";
import { completion } from "./assist/completion";
import { queryHighlight, redisLanguage } from "./assist/highlight";
import type { AssistCatalog } from "./assist/types";
import { Annotation, Compartment, EditorState, Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { redis, type Engine } from "./core";
import "./editor.css";

export type EditorHandle = {
  selection: () => string;
  selectStatement: () => boolean;
  format: () => Promise<void>;
  focus: () => void;
  assist: () => void;
};

type Props = {
  engine: Engine;
  value: string;
  onChange: (text: string) => void;
  selectionChanged: (selected: boolean) => void;
  run: (selectedOrFull: string) => void;
  api: RefObject<EditorHandle | null>;
  catalog: AssistCatalog;
  autoAssist: boolean;
  theme: string;
};

function languageFor(engine: Engine) {
  if (redis(engine)) return redisLanguage;
  if (engine === "mongodb") return json();
  return sql({
    dialect:
      engine === "sqlserver" ? MSSQL : engine === "mariadb" ? MariaSQL : MySQL,
  });
}

// Re-indent only whitespace. Re-serializing via JS would round large integers,
// change the spelling of doubles and potentially reorder MongoDB command keys.
function formatJson(raw: string) {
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

async function formatted(engine: Engine, raw: string) {
  if (engine === "mongodb") return formatJson(raw);
  if (engine === "redis" || engine === "redisCluster")
    return raw.trim().replace(/^\S+/, (s) => s.toUpperCase());
  const { format } = await import("sql-formatter");
  try {
    return format(raw, {
      language: engine === "sqlserver" ? "transactsql" : engine,
      keywordCase: "upper",
      tabWidth: 2,
    });
  } catch {
    throw new Error(
      "정렬할 수 없는 SQL입니다. 문법과 연결된 데이터베이스를 확인하세요.",
    );
  }
}

function selection(view: EditorView) {
  const { from, to } = view.state.selection.main;
  return view.state.sliceDoc(from, to);
}

// This action only highlights text. A separate, deliberate run always goes
// through the existing read-only and confirmation checks.
function selectStatement(view: EditorView) {
  const { state } = view;
  const at = state.selection.main.head;
  const tree = ensureSyntaxTree(state, state.doc.length, 40);
  if (!tree) return false;
  for (let node = tree.topNode.firstChild; node; node = node.nextSibling) {
    if (node.name !== "Statement" || node.to < at) continue;
    if (node.from > at && state.sliceDoc(at, node.from).trim()) break;
    view.dispatch({
      selection: { anchor: node.from, head: node.to },
      scrollIntoView: true,
    });
    view.focus();
    return true;
  }
  return false;
}

const external = Annotation.define<boolean>();
const assist = new Compartment();
const darkMode = new Compartment();

export function Editor({
  engine,
  value,
  onChange,
  selectionChanged,
  run,
  api,
  catalog,
  autoAssist,
  theme,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const requested = useRef(false);
  const [noMatches, setNoMatches] = useState(false);
  useLayoutEffect(() => {
    if (!noMatches) return;
    const timer = window.setTimeout(() => setNoMatches(false), 2400);
    return () => window.clearTimeout(timer);
  }, [noMatches]);

  function showAssist(v: EditorView) {
    if (v.composing) return false;
    v.focus();
    setNoMatches(false);
    requested.current = true;
    return startCompletion(v);
  }
  const callbacks = useRef({ run, onChange });
  useLayoutEffect(() => {
    callbacks.current = { run, onChange };
  }, [run, onChange]);

  useLayoutEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      doc: value,
      extensions: [
        // Tauri assigns a CSP nonce to the initial stylesheet in packaged builds.
        // CodeMirror needs it for the styles it mounts when a console opens.
        EditorView.cspNonce.of(
          document.querySelector<HTMLStyleElement>("#startup-theme")?.nonce ??
            "",
        ),
        Prec.highest(
          keymap.of([
            { key: "Mod-j", run: showAssist },
            { key: "Ctrl-Space", run: showAssist },
          ]),
        ),
        basicSetup,
        languageFor(engine),
        queryHighlight(engine),
        assist.of([]),
        darkMode.of([]),
        EditorView.lineWrapping,
        EditorState.tabSize.of(2),
        EditorView.contentAttributes.of({
          "aria-label": "쿼리 편집기",
          spellcheck: "false",
          autocapitalize: "off",
          autocorrect: "off",
        }),
        EditorState.phrases.of({
          Completions: "쿼리 제안",
          Find: "찾기",
          Replace: "바꾸기",
          next: "다음",
          previous: "이전",
          all: "모두",
          "match case": "대소문자 구분",
          "by word": "단어 단위",
          regexp: "정규식",
          replace: "바꾸기",
          "replace all": "모두 바꾸기",
          close: "닫기",
        }),
        Prec.highest(
          keymap.of([
            {
              key: "Mod-Enter",
              run: (v) => {
                if (v.composing) return false;
                closeCompletion(v);
                callbacks.current.run(selection(v) || v.state.doc.toString());
                return true;
              },
            },
            ...(redis(engine) || engine === "mongodb"
              ? []
              : [{ key: "Mod-Shift-l", run: selectStatement }]),
            { key: "Tab", run: acceptCompletion },
            { key: "Tab", run: nextSnippetField, shift: prevSnippetField },
            indentWithTab,
          ]),
        ),
        EditorView.updateListener.of((u) => {
          if (u.selectionSet || u.docChanged || u.focusChanged) {
            requested.current = false;
            setNoMatches(false);
          }
          if (requested.current && completionStatus(u.state) !== "pending") {
            requested.current = false;
            setNoMatches(!completionStatus(u.state));
          }
          if (u.selectionSet || u.docChanged)
            selectionChanged(!u.state.selection.main.empty);
          if (
            u.docChanged &&
            !u.transactions.some((t) => t.annotation(external))
          ) {
            callbacks.current.onChange(u.state.doc.toString());
          }
        }),
      ],
    });
    editor.current = view;
    return () => {
      editor.current = null;
      view.destroy();
    };
  }, []);

  // Explorer refreshes must not reset the editor's cursor, history or scroll.
  useLayoutEffect(() => {
    editor.current?.dispatch({
      effects: assist.reconfigure(completion(catalog, autoAssist)),
    });
  }, [catalog, autoAssist]);
  useLayoutEffect(() => {
    editor.current?.dispatch({
      effects: darkMode.reconfigure(EditorView.darkTheme.of(theme === "dark")),
    });
  }, [theme]);
  useLayoutEffect(() => {
    const v = editor.current;
    if (!v || value === v.state.doc.toString()) return;
    v.dispatch({
      changes: { from: 0, to: v.state.doc.length, insert: value },
      annotations: external.of(true),
    });
  }, [value]);

  useImperativeHandle(
    api,
    () => ({
      selection: () => (editor.current ? selection(editor.current) : ""),
      focus: () => editor.current?.focus(),
      assist: () => {
        if (editor.current) showAssist(editor.current);
      },
      selectStatement: () =>
        !!editor.current && selectStatement(editor.current),
      format: async () => {
        const v = editor.current;
        if (!v) return;
        const {
          doc,
          selection: { main },
        } = v.state;
        const from = main.empty ? 0 : main.from;
        const to = main.empty ? doc.length : main.to;
        const raw = doc.sliceString(from, to);
        if (!raw.trim()) return;
        const insert = await formatted(engine, raw);
        if (editor.current !== v || v.state.doc !== doc || raw === insert)
          return;
        v.dispatch({
          changes: { from, to, insert },
          selection: main.empty
            ? { anchor: Math.min(main.head, insert.length) }
            : { anchor: from, head: from + insert.length },
          userEvent: "input.format",
        });
        v.focus();
      },
    }),
    [engine],
  );

  return (
    <div className="quarry-editor" data-theme={theme} data-engine={engine}>
      <div className="editor-host" ref={host} />
      {noMatches && (
        <span className="assist-empty" role="status">
          현재 위치에 맞는 제안이 없습니다.
        </span>
      )}
    </div>
  );
}

import {
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { basicSetup } from "codemirror";
import {
  acceptCompletion,
  clearSnippet,
  closeBrackets,
  closeBracketsKeymap,
  closeCompletion,
  startCompletion,
  completionStatus,
  nextSnippetField,
  prevSnippetField,
} from "@codemirror/autocomplete";
import {
  history,
  historyKeymap,
  indentWithTab,
  selectAll,
  standardKeymap,
} from "@codemirror/commands";
import {
  bracketMatching,
  syntaxTree,
  syntaxTreeAvailable,
} from "@codemirror/language";
import {
  executableRange,
  sourceLocation,
  statementAtCursor,
  statementRange,
  type SourceLocation,
} from "./assist/statement";
import { completion } from "./assist/completion";
import { queryHighlight, languageFor } from "./assist/highlight";
import type { AssistCatalog } from "./assist/types";
import {
  Annotation,
  Compartment,
  EditorState,
  Prec,
  StateEffect,
  StateField,
  type ChangeDesc,
  type Text,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  keymap,
  placeholder,
  type DecorationSet,
} from "@codemirror/view";
import type { TextHit } from "./SearchPreview";
import { redis, type Column, type Engine } from "./core";
import { formatJson } from "./formatJson";
import { errorRange, type FailedQuery } from "./query-error";
import "./editor.css";

export type EditorHandle = {
  revealHit: (hit: TextHit) => void;
  focusRange: (range: { anchor: number; head?: number }) => void;
  selection: () => string;
  selectedSource: () => SourceLocation | undefined;
  focusError: (error: string, failed?: FailedQuery) => boolean;
  selectAll: () => void;
  selectStatement: () => void;
  run: () => void;
  runStatement: () => void;
  format: () => Promise<void>;
  focus: () => void;
  focusEnd: () => void;
  assist: () => void;
};

type Props = {
  engine: Engine;
  value: string;
  onChange: (text: string, changes: ChangeDesc, doc: Text) => void;
  onStatementMiss?: (reason?: string) => void;
  selectionChanged?: (selected: boolean) => void;
  statementChanged?: (lines: string | undefined) => void;
  failure?: { error: string; query: string; from: number };
  filter?: {
    columns: Column[];
    hint: string;
    cancel: () => void;
  };
  run: (
    selectedOrFull: string,
    statement?: { from: number; lines: string },
  ) => void;
  api: RefObject<EditorHandle | null>;
  catalog?: AssistCatalog;
  autoAssist?: boolean;
  documentMode?: boolean;
  theme: string;
};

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

// Preview only complete parser output. Cursor movement must never force a
// parse or copy a whole statement. Alt+Enter resolves the range again.
function statementPreview(show: Props["statementChanged"]) {
  const mark = Decoration.mark({ class: "cm-current-statement" });
  return ViewPlugin.define(
    (view) => {
      let lines: string | undefined;
      function preview(state: EditorState) {
        const tree = syntaxTree(state);
        const range =
          tree.length === state.doc.length && syntaxTreeAvailable(state)
            ? executableRange(state, tree)
            : undefined;
        const next =
          range && sourceLocation(state.doc, range.anchor, range.head).lines;
        if (next !== lines) {
          lines = next;
          show?.(lines);
        }
        return range && state.selection.main.empty
          ? Decoration.set(mark.range(range.anchor, range.head))
          : Decoration.none;
      }
      return {
        decorations: preview(view.state),
        update(u) {
          if (
            u.docChanged ||
            u.selectionSet ||
            syntaxTree(u.startState) !== syntaxTree(u.state)
          )
            this.decorations = preview(u.state);
        },
      };
    },
    {
      // Wrap the syntax tokens once per line, including nested error marks.
      provide: (plugin) =>
        EditorView.outerDecorations.of(
          (view) => view.plugin(plugin)?.decorations ?? Decoration.none,
        ),
    },
  );
}

type Problem = ReturnType<typeof errorRange>;
const markProblem = StateEffect.define<Problem>();
const problem = StateField.define<Problem>({
  create: () => undefined,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(markProblem)) return effect.value;
    }
    return tr.docChanged ? undefined : value;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (range) =>
      range?.head && range.head > range.anchor
        ? Decoration.set(
            Decoration.mark({ class: "cm-query-problem" }).range(
              range.anchor,
              range.head,
            ),
          )
        : Decoration.none,
    ),
});

function focusProblem(view: EditorView, range: Problem) {
  closeCompletion(view);
  // Typing a fix must never replace an unrelated selection when the original
  // diagnostic can no longer be mapped to the current document.
  view.dispatch({
    selection: range ?? { anchor: view.state.selection.main.head },
    scrollIntoView: true,
  });
  view.focus();
  return !!range;
}

// This action only highlights text. A separate, deliberate run always goes
// through the existing read-only and confirmation checks.
function selectStatement(view: EditorView, miss?: () => void) {
  if (view.composing) return false;
  closeCompletion(view);
  const selection = statementRange(view.state);
  if (selection) {
    view.dispatch({ selection, scrollIntoView: true });
    view.focus();
  } else miss?.();
  return true;
}

const external = Annotation.define<boolean>();
const highlightHit = StateEffect.define<TextHit>();
const queryHit = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    for (const effect of tr.effects) {
      if (effect.is(highlightHit))
        return Decoration.set([
          Decoration.mark({ class: "cm-query-hit" }).range(
            effect.value.start,
            effect.value.end,
          ),
        ]);
    }
    return tr.docChanged || tr.selection ? Decoration.none : value;
  },
  provide: (field) => EditorView.decorations.from(field),
});
// WebKit can deliver the search field's native undo/redo event to another
// contenteditable too. Only the editor that owns focus may change its history.
const focusedHistory = Prec.highest(
  EditorView.domEventHandlers({
    beforeinput(event, view) {
      if (
        event.inputType !== "historyUndo" &&
        event.inputType !== "historyRedo"
      )
        return false;
      if (view.contentDOM.contains(view.dom.ownerDocument.activeElement))
        return false;
      event.preventDefault();
      return true;
    },
  }),
);
const assist = new Compartment();
const darkMode = new Compartment();
const hint = new Compartment();

// Keep pasted predicates on one line without joining adjacent SQL tokens.
const filterSetup = [
  // An unfocused predicate should identify the column, even after a long
  // paste. Codemirror keeps its actual selection for the next editing action.
  EditorView.domEventHandlers({
    blur: (_event, view) => {
      view.scrollDOM.scrollLeft = 0;
    },
  }),
  history(),
  bracketMatching(),
  closeBrackets(),
  keymap.of([...closeBracketsKeymap, ...standardKeymap, ...historyKeymap]),
  EditorState.transactionFilter.of((tr) => {
    if (!tr.docChanged || tr.newDoc.lines === 1) return tr;
    const changes = [];
    for (let i = 1; i < tr.newDoc.lines; i++) {
      const from = tr.newDoc.line(i).to;
      changes.push({ from, to: from + 1, insert: " " });
    }
    return [tr, { changes, sequential: true }];
  }),
];

export function Editor({
  engine,
  value,
  onChange,
  selectionChanged,
  statementChanged,
  failure,
  onStatementMiss,
  filter,
  run,
  api,
  catalog,
  autoAssist = false,
  documentMode,
  theme,
}: Props) {
  const host = useRef<HTMLDivElement>(null);
  const editor = useRef<EditorView | null>(null);
  const knownColumns = useRef<Column[]>([]);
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
  const cancel = filter?.cancel;
  const callbacks = useRef({ run, onChange, cancel, onStatementMiss });
  function ambiguousScope(v: EditorView) {
    // A new, empty primary caret can coexist with visible secondary selections.
    // Falling back to the document here would run unselected statements.
    if (filter || documentMode || v.state.selection.ranges.length === 1)
      return false;
    callbacks.current.onStatementMiss?.(
      "커서가 여러 개입니다. 실행할 범위를 하나만 선택하세요.",
    );
    return true;
  }
  function submit(v: EditorView) {
    if (v.composing) return false;
    closeCompletion(v);
    v.focus();
    if (ambiguousScope(v)) return true;
    callbacks.current.run((!filter && selection(v)) || v.state.doc.toString());
    return true;
  }
  function runStatement(v: EditorView) {
    if (v.composing) return false;
    closeCompletion(v);
    v.focus();
    if (ambiguousScope(v)) return true;
    const current = statementAtCursor(v.state);
    if (current) callbacks.current.run(current.query, current);
    else callbacks.current.onStatementMiss?.();
    return true;
  }
  useLayoutEffect(() => {
    callbacks.current = { run, onChange, cancel, onStatementMiss };
  }, [run, onChange, cancel, onStatementMiss]);

  useLayoutEffect(() => {
    const view = new EditorView({
      parent: host.current!,
      doc: value,
      extensions: [
        focusedHistory,
        ...(filter || documentMode
          ? []
          : [
              queryHit,
              problem,
              ...(redis(engine) || engine === "mongodb"
                ? []
                : [statementPreview(statementChanged)]),
              Prec.highest(
                keymap.of([
                  {
                    key: "F8",
                    run: (v) => {
                      const range = v.state.field(problem);
                      return !v.composing && !!range && focusProblem(v, range);
                    },
                  },
                ]),
              ),
            ]),
        // Tauri assigns a CSP nonce to the initial stylesheet in packaged builds.
        // CodeMirror needs it for the styles it mounts when an editor opens.
        EditorView.cspNonce.of(
          document.querySelector<HTMLStyleElement>("#startup-theme")?.nonce ??
            "",
        ),
        Prec.highest(
          keymap.of([
            ...(documentMode
              ? []
              : [
                  { key: "Mod-j", run: showAssist },
                  { key: "Ctrl-Space", run: showAssist },
                ]),
            { key: "Mod-Enter", run: submit },
            { key: "Tab", run: acceptCompletion },
            { key: "Tab", run: nextSnippetField, shift: prevSnippetField },
          ]),
        ),
        filter
          ? [
              Prec.highest(
                keymap.of([
                  {
                    key: "Enter",
                    run: (v) =>
                      !v.composing && (acceptCompletion(v) || submit(v)),
                    shift: submit,
                  },
                  {
                    key: "Escape",
                    run: (v) => {
                      if (v.composing) return false;
                      const open = completionStatus(v.state) === "active";
                      closeCompletion(v);
                      if (!open) {
                        clearSnippet(v);
                        callbacks.current.cancel?.();
                        v.contentDOM.blur();
                      }
                      return true;
                    },
                  },
                ]),
              ),
              filterSetup,
              hint.of([]),
            ]
          : [
              basicSetup,
              EditorView.lineWrapping,
              Prec.highest(
                keymap.of([
                  ...(redis(engine) || engine === "mongodb"
                    ? []
                    : [
                        {
                          key: "Alt-Enter",
                          run: runStatement,
                        },
                        {
                          key: "Mod-Shift-l",
                          run: (v: EditorView) =>
                            selectStatement(
                              v,
                              callbacks.current.onStatementMiss,
                            ),
                        },
                      ]),
                  ...(documentMode ? [] : [indentWithTab]),
                ]),
              ),
            ],
        languageFor(engine),
        queryHighlight(engine, !!filter),
        assist.of([]),
        darkMode.of([]),
        EditorState.tabSize.of(2),
        EditorView.contentAttributes.of({
          "aria-label": documentMode
            ? "Extended JSON"
            : filter
              ? "필터 조건"
              : "쿼리 편집기",
          "aria-multiline": String(!filter),
          spellcheck: "false",
          autocapitalize: "off",
          autocorrect: "off",
        }),
        EditorState.phrases.of({
          Completions: filter ? "필터 제안" : "쿼리 제안",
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
            selectionChanged?.(
              u.state.selection.ranges.some((range) => !range.empty),
            );
          if (
            u.docChanged &&
            !u.transactions.some((t) => t.annotation(external))
          ) {
            callbacks.current.onChange(
              u.state.doc.toString(),
              u.changes,
              u.state.doc,
            );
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
    if (!catalog) return;
    // A table temporarily clears the grid during reloads. Keep its last
    // schema available while editing a failed or empty filter.
    if (filter?.columns.length) knownColumns.current = filter.columns;
    editor.current?.dispatch({
      effects: assist.reconfigure(
        completion(catalog, autoAssist, filter && knownColumns.current),
      ),
    });
  }, [catalog, autoAssist, filter?.columns]);
  useLayoutEffect(() => {
    if (filter)
      editor.current?.dispatch({
        effects: hint.reconfigure(placeholder(filter.hint)),
      });
  }, [filter?.hint]);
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
  const problemRange = useMemo(
    () =>
      failure &&
      errorRange(failure.error, { ...failure, source: value }, value),
    [value, failure?.error, failure?.query, failure?.from],
  );
  useLayoutEffect(() => {
    const view = editor.current;
    if (!view || (!problemRange && !view.state.field(problem, false))) return;
    view.dispatch({ effects: markProblem.of(problemRange) });
  }, [problemRange]);

  useImperativeHandle(
    api,
    () => ({
      revealHit: (hit) => {
        const view = editor.current;
        if (
          !view ||
          hit.start < 0 ||
          hit.end > view.state.doc.length ||
          hit.start >= hit.end
        )
          return;
        closeCompletion(view);
        view.dispatch({
          selection: { anchor: hit.start },
          effects: [
            highlightHit.of(hit),
            EditorView.scrollIntoView(hit.start, { y: "center", x: "nearest" }),
          ],
        });
        view.focus();
      },
      focusRange: (range) => {
        const view = editor.current;
        if (
          !view ||
          Math.max(range.anchor, range.head ?? 0) > view.state.doc.length
        )
          return;
        view.dispatch({
          selection: range,
          effects: EditorView.scrollIntoView(range.anchor, { y: "center" }),
        });
        view.focus();
      },
      selection: () => (editor.current ? selection(editor.current) : ""),
      selectedSource: () => {
        const state = editor.current?.state;
        const range = state?.selection.main;
        return state && range && !range.empty
          ? sourceLocation(state.doc, range.from, range.to)
          : undefined;
      },
      focusError: (error, failed) => {
        const v = editor.current;
        if (!v) return false;
        const range =
          failed && errorRange(error, failed, v.state.doc.toString());
        return focusProblem(v, range);
      },
      selectAll: () => {
        const v = editor.current;
        if (!v) return;
        closeCompletion(v);
        v.focus();
        selectAll(v);
      },
      focus: () => editor.current?.focus(),
      focusEnd: () => {
        const v = editor.current;
        if (!v) return;
        closeCompletion(v);
        v.dispatch({
          selection: { anchor: v.state.doc.length },
          scrollIntoView: true,
        });
        v.focus();
      },
      assist: () => {
        if (editor.current) showAssist(editor.current);
      },
      run: () => {
        if (editor.current) submit(editor.current);
      },
      runStatement: () => {
        if (editor.current) runStatement(editor.current);
      },
      selectStatement: () => {
        if (editor.current)
          selectStatement(editor.current, callbacks.current.onStatementMiss);
      },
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
    <div
      className="quarry-editor"
      data-theme={theme}
      data-engine={engine}
      data-error-location={problemRange ? true : undefined}
    >
      <div className="editor-host" ref={host} />
      {noMatches && (
        <span className="assist-empty" role="status">
          현재 위치에 맞는 제안이 없습니다.
        </span>
      )}
    </div>
  );
}

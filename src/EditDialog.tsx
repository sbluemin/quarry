import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  Braces,
  Check,
  Columns2,
  KeyRound,
  Minus,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  Undo2,
} from "lucide-react";
import {
  api,
  display,
  pretty,
  redis,
  sql,
  type DbObject,
  type Doc,
  type Edit,
  type Profile,
  type Request,
} from "./core";
import { Brand, Confirm, ErrorBox, Modal, Spinner } from "./ui";
import { isConflict, prepareConflict, type Conflict } from "./editConflict";
import { ConflictReview } from "./ConflictReview";
import { shortcut } from "./platform";
import { duplicateInput, invalidInput } from "./sql-input";
import { QueryError } from "./QueryError";
import { diagnostic } from "./query-error";
import { documentChanges } from "./documentChanges";
import { Editor, type EditorHandle } from "./Editor";
import {
  DocumentIssue,
  documentPosition,
  parseDocument,
} from "./documentInput";
import {
  SqlFields,
  sqlData,
  valueCell,
  initialCell,
  type Cell,
} from "./SqlFields";
import {
  RedisFields,
  redisData,
  initialRedis,
  expiryBaseline,
  type RedisState,
} from "./RedisFields";
import "./edit.css";

function identity(p: Profile, edit: Edit): Doc | undefined {
  if (edit.mode === "insert" || redis(p.engine)) return;
  if (p.engine === "mongodb") {
    if (!edit.doc || !Object.hasOwn(edit.doc, "_id"))
      throw new Error("_id가 없어 문서를 식별할 수 없습니다.");
    return { _id: edit.doc._id, original: edit.doc };
  }
  const keys = edit.columns.flatMap((column, i) =>
    column.primary ? [[column.name, edit.row?.[i]]] : [],
  );
  if (!keys.length || keys.some(([, value]) => value == null))
    throw new Error("행을 식별하려면 모든 기본 키 값이 필요합니다.");
  return Object.fromEntries(keys);
}

function partialKey(edit: Edit) {
  const snapshot = edit.keySnapshot;
  return snapshot &&
    snapshot.type !== "string" &&
    snapshot.size > snapshot.rows.length
    ? snapshot
    : undefined;
}

function DeleteReview({
  p,
  edit,
  acknowledge,
}: {
  p: Profile;
  edit: Edit;
  acknowledge: (confirmed: boolean) => void;
}) {
  if (edit.mode === "removeEntry") {
    const noun = edit.target.object?.kind === "hash" ? "필드" : "멤버";
    return (
      <div className="edit-delete">
        <p>
          {edit.lastEntry
            ? "마지막 항목은 키와 함께 삭제됩니다. 키를 지우려면 ‘키 전체 삭제’를 사용하세요."
            : "선택한 " +
              noun +
              " 하나만 삭제합니다. 키와 만료 시간은 유지합니다."}
        </p>
        <pre>
          {pretty(
            Object.fromEntries(
              edit.columns.map((column, i) => [column.name, edit.row?.[i]]),
            ),
          )}
        </pre>
      </div>
    );
  }
  const isRedis = redis(p.engine);
  const snapshot = edit.keySnapshot;
  const size = snapshot?.size.toLocaleString("ko-KR");
  const partial = partialKey(edit);
  const summary = isRedis
    ? edit.target.object?.name
    : p.engine === "mongodb"
      ? pretty(edit.doc)
      : pretty(
          Object.fromEntries(
            edit.columns.map((column, i) => [column.name, edit.row?.[i]]),
          ),
        );
  return (
    <div className="edit-delete">
      <p>
        {snapshot
          ? snapshot.type === "string"
            ? "이 키와 값 전체(" + size + "바이트)를 삭제합니다."
            : "이 키와 항목 " + size + "개를 모두 삭제합니다."
          : p.engine === "mongodb"
            ? "이 문서를 삭제합니다."
            : "이 행을 삭제합니다."}{" "}
        삭제 후에는 되돌릴 수 없습니다.
      </p>
      <pre>{summary}</pre>
      {partial &&
        (partial.digest ? (
          <p className="edit-hint">
            현재 페이지 밖의 항목을 포함해 전체 값을 다시 확인합니다.
          </p>
        ) : (
          <label className="unchecked-key">
            <input
              type="checkbox"
              required
              onChange={(e) => acknowledge(e.target.checked)}
            />
            <span>
              현재 페이지 밖의{" "}
              {(partial.size - partial.rows.length).toLocaleString("ko-KR")}개
              항목은 변경 여부를 확인할 수 없습니다. 이 항목도 모두 삭제합니다.
            </span>
          </label>
        ))}
    </div>
  );
}

type Difference = {
  name: string;
  before?: string;
  after?: string;
  checkExisting?: boolean;
};

function differences(
  p: Profile,
  edit: Edit,
  data: Doc,
  state: RedisState,
): Difference[] {
  if (sql(p.engine)) {
    const format = (v: unknown) =>
      v === null ? "NULL" : JSON.stringify(display(v));
    return edit.columns.flatMap(({ name }, i) =>
      Object.hasOwn(data, name)
        ? [
            {
              name,
              before: edit.row ? format(edit.row[i]) : undefined,
              after: format(data[name]),
            },
          ]
        : [],
    );
  }
  if (p.engine === "mongodb") {
    return documentChanges(edit.doc ?? {}, data);
  }
  const diff: Difference[] = [];
  const prev = initialRedis(edit);
  if (edit.mode === "insert") diff.push({ name: state.kind, after: state.key });
  if (data.value != null) {
    const score = state.kind === "zset";
    diff.push({
      name: score ? state.value + " · 점수" : state.field || "값",
      checkExisting: data.onlyIfAbsent === true,
      before: edit.row ? (score ? prev.score : pretty(prev.value)) : undefined,
      after: score ? String(data.score) : pretty(data.value),
    });
  }
  if (data.ttl != null) {
    const expiry = (ttl: unknown) => (ttl === -1 ? "무기한" : ttl + "초");
    diff.push({
      name: "만료 시간",
      before: edit.ttl != null ? expiry(edit.ttl) : undefined,
      after:
        state.renew && edit.ttl === data.ttl
          ? "저장 시점부터 " + expiry(data.ttl)
          : expiry(data.ttl),
    });
  }
  return diff;
}

function Comparison({
  rows,
  jump,
}: {
  rows: Difference[];
  jump?: (name: string) => void;
}) {
  return (
    <section className="comparison" aria-label="변경 미리 보기">
      <div>
        <b>항목</b>
        <b>
          <Minus aria-hidden size={14} /> 조회한 값
        </b>
        <b>
          <Plus aria-hidden size={14} /> 저장할 값
        </b>
      </div>
      {rows.map(({ name, before, after, checkExisting }, i) => (
        <div key={i}>
          {jump ? (
            <button
              type="button"
              className="plain"
              onClick={() => jump(name)}
              aria-label={name + " 편집"}
              title={name + " 편집"}
            >
              <span>{name}</span>
              <Pencil size={12} />
            </button>
          ) : (
            <b>{name}</b>
          )}
          {checkExisting ? (
            <small>없을 때만 추가</small>
          ) : before == null ? (
            <small>—</small>
          ) : (
            <pre>{before}</pre>
          )}
          {after == null ? <strong>필드 삭제</strong> : <pre>{after}</pre>}
        </div>
      ))}
      {!rows.length && <p className="edit-hint">비교할 변경 값이 없습니다.</p>}
    </section>
  );
}

export function EditDialog({
  p,
  edit: initial,
  close,
  done,
}: {
  p: Profile;
  edit: Edit;
  close: (reason?: "stale" | "converged") => void;
  done: (object: DbObject, insertedKey?: Doc) => void;
}) {
  const [edit, setEdit] = useState(initial);
  const form = useRef<HTMLFormElement>(null);
  const documentEditor = useRef<EditorHandle>(null);
  const [search, setSearch] = useState("");
  const editBody = useRef<HTMLElement>(null);
  const [review, setReview] = useState<{
    rows: Difference[];
    height?: number;
  }>();
  const lastInput = useRef<HTMLElement | null>(null);
  const [jump, setJump] = useState<{
    column?: number;
    redisValue?: boolean;
    range?: { anchor: number; head?: number };
  }>({ column: initial.column });
  const [invalid, setInvalid] = useState<string>();
  const reviewButton = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    const root = form.current;
    if (!root || initial.mode === "delete" || initial.mode === "removeEntry")
      return;
    if (review) {
      reviewButton.current?.focus({ preventScroll: true });
      return;
    }
    const { column } = jump;
    if (jump.redisValue) {
      const input = root.querySelector<HTMLTextAreaElement>(
        ".edit-redis textarea",
      );
      input?.focus();
      input?.select();
      return;
    }
    if (documentEditor.current) {
      if (jump.range) return documentEditor.current.focusRange(jump.range);
      if (column != null) {
        const pos = documentPosition(
          pretty(initial.doc),
          initial.columns[column]?.name,
        );
        if (pos) return documentEditor.current.focusRange(pos);
      }
      if (initial.mode === "insert" && !lastInput.current)
        return documentEditor.current.focusRange({ anchor: 4 });
      return documentEditor.current.focus();
    }
    if (
      column == null &&
      lastInput.current?.isConnected &&
      !lastInput.current.hasAttribute("readonly")
    ) {
      lastInput.current.focus();
      return;
    }
    const field =
      root.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        `[data-edit-column="${column}"]`,
      ) ??
      root.querySelector<HTMLInputElement | HTMLTextAreaElement>(
        "[data-edit-column], .edit-redis :is(input,textarea):not([readonly])",
      );
    if (!field) return;
    field.focus({ preventScroll: true });
    field.closest(".edit-column")?.scrollIntoView({ block: "nearest" });
    if (field.hasAttribute("data-edit-column")) field.select();
  }, [initial, review, jump]);
  const [conflict, setConflict] = useState<Conflict>();
  const [stale, setStale] = useState(false);
  const [listMoved, setListMoved] = useState(false);
  const { mode, target } = edit;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useLayoutEffect(() => {
    if (!error || invalid || document.activeElement !== document.body) return;
    const summary = form.current?.querySelector<HTMLElement>(
      ".edit-error summary",
    );
    (
      summary ??
      (review ? reviewButton.current : lastInput.current) ??
      form.current?.querySelector<HTMLElement>("footer button")
    )?.focus();
  }, [error, invalid, review]);
  const [discard, setDiscard] = useState(false);
  const isRedis = redis(p.engine);
  const isSql = sql(p.engine);
  const deleting = mode === "delete" || mode === "removeEntry";
  const originalCells = useMemo(
    () => (isSql ? edit.columns.map((_, i) => initialCell(edit, i)) : []),
    [edit, isSql],
  );
  const originalSource = useMemo(
    () => (mode === "insert" ? "{\n  \n}" : pretty(edit.doc ?? {})),
    [edit.doc, mode],
  );
  const originalState = useMemo(() => initialRedis(edit), [edit]);
  // A copied value is an explicit input for INSERT, never an UPDATE identity or original snapshot.
  const [cells, setCells] = useState(() =>
    originalCells.map((cell, index) => {
      const column = edit.columns[index];
      return edit.template && !column.primary && !column.generated
        ? valueCell(edit.template[index])
        : cell;
    }),
  );
  const [source, setSource] = useState(originalSource);
  function formatDocument() {
    try {
      setSource(pretty(parseDocument(source)));
      setError("");
      documentEditor.current?.focus();
    } catch (err) {
      if (err instanceof DocumentIssue)
        documentEditor.current?.focusRange(err.range);
      setError(err instanceof Error ? err.message : String(err));
    }
  }
  const [state, setState] = useState(originalState);
  // A single checkpoint belongs to this dialog. Typing again starts a new draft.
  const [checkpoint, setCheckpoint] = useState<{
    cells: Cell[];
    source: string;
    state: RedisState;
  }>();
  const noun =
    mode === "removeEntry"
      ? state.kind === "hash"
        ? "필드"
        : "멤버"
      : isRedis
        ? "키"
        : isSql
          ? "행"
          : "문서";
  const addingMember =
    isRedis && mode === "update" && !edit.row && state.kind !== "string";
  const title =
    mode === "ttl"
      ? "만료 시간 변경"
      : addingMember
        ? "항목 추가"
        : noun +
          " " +
          {
            insert: "추가",
            update: "수정",
            delete: "삭제",
            removeEntry: "삭제",
          }[mode];
  const sqlPatch = isSql && mode !== "delete" ? sqlData(edit, cells) : {};
  const dirtyCount = Object.keys(sqlPatch).length;
  const dirty =
    !deleting &&
    (isSql
      ? dirtyCount > 0
      : isRedis
        ? (Object.keys(state) as (keyof RedisState)[]).some(
            (key) => state[key] !== originalState[key],
          )
        : source !== originalSource);
  const noChange =
    !dirty && (mode === "ttl" || (mode === "update" && !addingMember));
  const recheck = (deleting && stale) || listMoved;
  const [acknowledged, setAcknowledged] = useState(false);
  const partial = partialKey(edit);
  const blocked =
    busy ||
    p.readOnly ||
    noChange ||
    edit.lastEntry ||
    recheck ||
    (partial && !partial.digest && !acknowledged);
  function reset() {
    setInvalid(undefined);
    setCheckpoint({ cells, source, state });
    setCells(originalCells);
    setSource(originalSource);
    setState(originalState);
    setError("");
    resume();
  }
  function undoReset() {
    if (!checkpoint || dirty || busy) return;
    setCells(checkpoint.cells);
    setSource(checkpoint.source);
    setState(checkpoint.state);
    setCheckpoint(undefined);
    resume();
  }
  const path = [
    p.name,
    isRedis ? "DB " + target.database : target.database,
    target.object?.schema,
    target.object?.name,
  ]
    .filter(Boolean)
    .join(" / ");
  const rowKey =
    edit.row && !isRedis
      ? edit.columns
          .flatMap((column, i) =>
            column.primary ? [column.name + " = " + display(edit.row![i])] : [],
          )
          .join(" · ")
      : "";
  const submit = async (preview = false) => {
    if (blocked || conflict) return;
    setError("");
    let sent: Doc | undefined;
    try {
      const object =
        isRedis && mode === "insert"
          ? { name: state.key, schema: "", kind: state.kind }
          : target.object;
      if (!object?.name) throw new Error("대상을 선택하세요.");
      const request: Request = {
        database: target.database,
        schema: object.schema,
        object: object.name,
        action: mode === "ttl" ? "update" : mode,
        key: identity(p, edit),
        original:
          (isSql ||
            (isRedis && (mode === "update" || mode === "removeEntry"))) &&
          edit.row
            ? Object.fromEntries(
                edit.columns.map((c, i) => [c.name, edit.row![i]]),
              )
            : undefined,
        confirmed: true,
      };
      if (edit.listPosition && request.original) {
        Object.assign(request.original, edit.listPosition);
        // A value-only conflict can rebase the edit. The position proof
        // still belongs to the snapshot from the first page read.
        if (edit.listPosition.digest && initial.row?.[1] !== edit.row?.[1])
          request.original.snapshotValue = initial.row?.[1];
      }
      if (isRedis && mode === "delete") {
        if (!edit.keySnapshot) throw new Error("키를 다시 조회하세요.");
        request.original = {
          ...edit.keySnapshot,
          expiresAt: expiryBaseline(edit),
        };
      }
      if (mode === "removeEntry") request.data = { type: state.kind };
      if (!deleting) {
        if (isSql) {
          const issue = invalidInput(p.engine, edit.columns, sqlPatch);
          if (issue) {
            setInvalid(issue.name);
            setError(issue.error);
            resume(issue.name);
            return;
          }
          request.data = sqlPatch;
        } else if (isRedis) request.data = redisData(edit, state);
        else {
          const doc = parseDocument(source);
          if (mode === "update" && pretty(doc._id) !== pretty(edit.doc?._id)) {
            setJump({ range: documentPosition(source, "_id", true) });
            throw new Error("_id는 변경할 수 없습니다.");
          }
          if (mode === "update" && pretty(doc) === originalSource)
            throw new Error("공백을 제외하면 변경된 값이 없습니다.");
          request.data = doc;
        }
        if (preview) {
          setReview({
            rows: differences(p, edit, request.data, state),
            height: editBody.current?.offsetHeight,
          });
          return;
        }
      }
      setBusy(true);
      sent = request.data;
      const out = await api.run(p.id, request);
      if (deleting && out.affected === 0)
        throw new Error(
          "이미 삭제되었거나 만료됐습니다. 새로고침 후 확인하세요.",
        );
      done(object, out.insertedKey);
    } catch (err) {
      setBusy(false);
      if (deleting) setStale(true);
      if (err instanceof DocumentIssue)
        documentEditor.current?.focusRange(err.range);
      if (isConflict(err) && sent) {
        setStale(true);
        setReview(undefined);
        if (edit.listPosition && err.current.listMoved === true) {
          setListMoved(true);
          setError(
            "목록 길이나 주변 값이 바뀌어 저장하지 않았습니다. 다시 조회한 뒤 수정할 항목을 선택하세요.",
          );
          setJump({ redisValue: true });
          return;
        }
        if (
          isRedis &&
          state.kind === "set" &&
          sent.onlyIfAbsent &&
          err.current.memberExists === true
        ) {
          setError("이미 있는 멤버입니다. 다른 값을 입력하세요.");
          setInvalid("value");
          setJump({ redisValue: true });
          return;
        }
        const plan = prepareConflict(p.engine, edit, sent, err.current);
        if (plan?.converged) close("converged");
        else if (plan) setConflict(plan);
        else setError("원본이 변경되었습니다. 새로고침 후 다시 확인하세요.");
      } else {
        const message = err instanceof Error ? err.message : String(err);
        if (sent && isSql && target.object) {
          const field = duplicateInput(message, target.object.name, sent);
          if (field) {
            setInvalid(field);
            resume(field);
          }
        }
        if (sent && p.engine === "mongodb") {
          const field = diagnostic(message).duplicateField;
          setReview(undefined);
          setJump({ range: documentPosition(source, field, true) });
        }
        setError(message);
      }
    }
  };
  const applyConflict = (merged: Doc) => {
    if (!conflict) return;
    const { latest } = conflict;
    if (isSql) {
      const row = latest.columns.map(({ name }) => merged[name]);
      const next = { ...latest, row };
      setCells(row.map((_, i) => initialCell(next, i)));
    } else if (isRedis) {
      const key = state.kind === "zset" ? "score" : "value";
      let next = state;
      if (conflict.expiry && merged.ttl == null) {
        const current = initialRedis(latest);
        next =
          mode === "ttl"
            ? current
            : {
                ...state,
                expiry: "keep",
                seconds: current.seconds,
                renew: false,
              };
      }
      if (Object.hasOwn(merged, key))
        next = { ...next, [key]: String(merged[key]) };
      setState(next);
      lastInput.current = null;
    } else setSource(pretty(merged));
    setEdit(latest);
    setConflict(undefined);
    setJump({ column: undefined });
  };
  const dismiss = () => {
    if (busy) return;
    if (conflict) {
      setJump({ column: undefined });
      return setConflict(undefined);
    }
    if (dirty) setDiscard(true);
    else close(stale ? "stale" : undefined);
  };
  function resume(name?: string) {
    if (busy) return;
    if (name != null) {
      setJump({
        column: edit.columns.findIndex((column) => column.name === name),
      });
      if (!name.toLowerCase().includes(search.trim().toLowerCase()))
        setSearch("");
    } else setJump({ column: undefined });
    setReview(undefined);
  }
  return (
    <>
      <Modal
        title={title}
        close={review ? () => resume() : dismiss}
        wide={!deleting && !isRedis}
      >
        <form
          ref={form}
          className="edit-dialog"
          data-unsaved={dirty || busy}
          onChange={(e) => {
            if (deleting) return;
            setError("");
            setInvalid(undefined);
            if (!(
              e.target instanceof HTMLInputElement && e.target.type === "search"
            ))
              setCheckpoint(undefined);
          }}
          onKeyDownCapture={(e) => {
            if (
              !checkpoint ||
              dirty ||
              e.nativeEvent.isComposing ||
              !(e.metaKey || e.ctrlKey) ||
              e.altKey ||
              e.shiftKey ||
              e.key.toLowerCase() !== "z" ||
              (e.target as HTMLElement).closest(
                'input[type="search"], .cm-panel',
              )
            )
              return;
            e.preventDefault();
            e.stopPropagation();
            undoReset();
          }}
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            if (e.metaKey || e.ctrlKey) {
              e.preventDefault();
              if (
                dirty &&
                !review &&
                !e.repeat &&
                e.currentTarget.reportValidity()
              )
                void submit(true);
            } else if (e.target instanceof HTMLInputElement) e.preventDefault();
          }}
        >
          <div className="edit-target">
            <Brand engine={p.engine} size={16} />
            <span className={isRedis ? "key-path" : undefined} title={path}>
              {path}
            </span>
            {rowKey && (
              <code className="row-key" title={rowKey}>
                <KeyRound size={13} />
                <span className="ell">{rowKey}</span>
              </code>
            )}
            {isRedis && mode !== "insert" && <code>{state.kind}</code>}
          </div>
          <section
            ref={editBody}
            className="modalbody"
            hidden={!!review || !!conflict}
          >
            <fieldset
              disabled={busy}
              onFocus={(event) => {
                if (!(event.target instanceof HTMLButtonElement))
                  lastInput.current = event.target;
              }}
            >
              {listMoved ? (
                <div className="edit-redis">
                  <label>
                    내 입력 · 이전 인덱스 {display(edit.row?.[0])}
                    <textarea readOnly rows={3} value={state.value} />
                  </label>
                </div>
              ) : deleting ? (
                <DeleteReview p={p} edit={edit} acknowledge={setAcknowledged} />
              ) : isRedis ? (
                <RedisFields
                  edit={edit}
                  state={state}
                  setState={setState}
                  invalid={invalid}
                />
              ) : isSql ? (
                <SqlFields
                  edit={edit}
                  cells={cells}
                  setCells={setCells}
                  search={search}
                  setSearch={setSearch}
                  onRevert={(name) => {
                    setError("");
                    setInvalid(undefined);
                    resume(name);
                  }}
                  invalid={invalid}
                />
              ) : (
                <div className="edit-document" inert={busy}>
                  <div className="edit-json-tools">
                    <span>Extended JSON</span>
                    <button
                      className="plain"
                      type="button"
                      onClick={formatDocument}
                    >
                      <Braces size={15} />
                      정렬
                    </button>
                  </div>
                  <Editor
                    engine="mongodb"
                    documentMode
                    value={source}
                    onChange={(text) => {
                      setCheckpoint(undefined);
                      setSource(text);
                      setError("");
                    }}
                    run={() => {
                      if (dirty && !review) void submit(true);
                    }}
                    api={documentEditor}
                    theme={document.documentElement.dataset.theme ?? "light"}
                  />
                  <p className="edit-hint">
                    {edit.mode === "insert"
                      ? "_id를 생략하면 MongoDB가 자동으로 생성합니다."
                      : "_id는 유지하세요. 저장하면 문서 전체를 교체합니다."}
                  </p>
                </div>
              )}
            </fieldset>
          </section>
          {review && (
            <section className="modalbody" style={{ height: review.height }}>
              <Comparison
                rows={review.rows}
                jump={isSql ? resume : undefined}
              />
              {p.engine === "mongodb" && mode === "update" && (
                <p className="edit-hint">
                  저장 시 원본과 다시 비교한 뒤 문서 전체를 교체합니다.
                </p>
              )}
            </section>
          )}
          {error && (
            <div className="edit-error">
              {!isRedis ? (
                <QueryError error={error} />
              ) : (
                <ErrorBox error={error} />
              )}
            </div>
          )}
          {conflict ? (
            <ConflictReview
              plan={conflict}
              back={dismiss}
              accept={applyConflict}
            />
          ) : (
            <footer>
              {dirty && !listMoved && (
                <button
                  ref={reviewButton}
                  type="button"
                  disabled={busy}
                  title={review ? "편집으로 (Esc)" : shortcut("변경 비교 (⌘↵)")}
                  aria-keyshortcuts={
                    review ? "Escape" : "Control+Enter Meta+Enter"
                  }
                  onClick={(e) => {
                    if (review) resume();
                    else if (e.currentTarget.form?.reportValidity())
                      void submit(true);
                  }}
                >
                  {review ? <ArrowLeft size={14} /> : <Columns2 size={14} />}
                  {review ? "편집으로" : "변경 비교"}
                </button>
              )}
              {isSql && !deleting && (
                <small>
                  {dirtyCount
                    ? dirtyCount +
                      "개 열 " +
                      (mode === "update" ? "변경" : "입력")
                    : mode === "insert"
                      ? "모든 열에 기본값 사용"
                      : "변경 없음"}
                </small>
              )}
              <span className="spacer" />
              {dirty && !listMoved && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={reset}
                  className="plain reset"
                >
                  <RotateCcw size={14} />
                  {edit.template
                    ? "모두 비우기"
                    : dirtyCount > 1
                      ? "모두 되돌리기"
                      : "원래대로"}
                </button>
              )}
              {checkpoint && !dirty && (
                <button
                  type="button"
                  className="plain"
                  title={shortcut("초기화 취소 (⌘Z)")}
                  aria-keyshortcuts="Control+Z Meta+Z"
                  onClick={undoReset}
                  disabled={busy}
                >
                  <Undo2 size={14} /> 초기화 취소
                </button>
              )}
              <button type="button" onClick={dismiss} disabled={busy}>
                {recheck ? "닫고 다시 조회" : "취소"}
              </button>
              <button
                className={deleting ? "danger" : "primary"}
                type="submit"
                disabled={blocked}
              >
                {busy ? (
                  <Spinner />
                ) : deleting ? (
                  <Trash2 size={15} />
                ) : (
                  <Check size={15} />
                )}
                {deleting
                  ? noun + " 삭제"
                  : mode === "insert" || addingMember
                    ? title
                    : "변경 저장"}
              </button>
            </footer>
          )}
        </form>
      </Modal>
      {discard && (
        <Confirm
          title="편집 닫기"
          action="변경 버리기"
          onCancel={() => {
            setDiscard(false);
            if (listMoved) setJump({ redisValue: true });
          }}
          onOk={() => close(stale ? "stale" : undefined)}
          body={
            listMoved
              ? "입력한 값을 버리고 목록을 다시 조회할까요? 필요한 값은 먼저 복사해 두세요."
              : "저장하지 않은 입력이 있습니다. 변경 사항을 버리고 닫을까요?"
          }
        />
      )}
    </>
  );
}

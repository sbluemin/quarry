import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  History,
  Bookmark,
  Trash2,
  X,
  Copy,
  Search,
  Undo2,
} from "lucide-react";
import { IconBtn, Brand, Confirm } from "./ui";
import { shortcut } from "./platform";
import { snippetPreview } from "./SearchPreview";
import { aroundDifference, queryDifferences } from "./queryHistory";
import type { Profile, Snippet, Tab } from "./core";
function timestamp(ms: number) {
  const d = new Date(ms);
  return d.toLocaleDateString() === new Date().toLocaleDateString()
    ? d.toTimeString().slice(0, 8)
    : d.toLocaleString("ko-KR", {
        month: "short",
        day: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
      });
}

export function SnippetList({
  notify,
  history,
  entries,
  tabs,
  profile,
  open,
  update,
}: {
  notify: (message: string) => void;
  history: boolean;
  entries: Snippet[];
  tabs: Tab[];
  profile: (id: string) => Profile | undefined;
  open: (s: Snippet) => void;
  update: (s: Snippet[], restore?: ReadonlyMap<string, string>) => boolean;
}) {
  const [q, setQ] = useState("");
  const [deleting, setDeleting] = useState<Snippet[]>();
  const [undo, setUndo] = useState<{
    before: Snippet[];
    after: Snippet[];
    links: Map<string, string>;
  }>();
  const focusAfterChange = useRef<number | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const searching = !!q.trim();
  const kind = history ? "실행 기록" : "저장한 쿼리";
  // One undo belongs to this panel and only this exact revision. A new
  // result or save must never be lost by restoring an older list.
  useLayoutEffect(() => {
    if (undo && undo.after !== entries) setUndo(undefined);
    const at = focusAfterChange.current;
    if (at === undefined) return;
    focusAfterChange.current = undefined;
    const items =
      list.current?.querySelectorAll<HTMLButtonElement>(".snippet-open");
    (items?.[Math.min(at, items.length - 1)] ?? input.current)?.focus();
  }, [entries, undo]);
  const differences = useMemo(
    () => queryDifferences(entries.map((s) => s.query.trimStart())),
    [entries],
  );
  const terms = q.trim().toLowerCase().split(/\s+/);
  const filtered = entries.filter((s) => {
    const p = profile(s.id);
    if (!p) return false;
    if (!terms[0]) return true;
    const body = [
      s.label,
      p.name,
      s.database,
      s.query,
      s.issue?.status,
      s.issue?.message,
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => body.includes(term));
  });
  function remove(batch: Snippet[]) {
    const removing = new Set(batch);
    const after = entries.filter((s) => !removing.has(s));
    if (after.length === entries.length || !update(after)) return;
    const links = new Map<string, string>();
    if (!history) {
      const ids = new Set(batch.map((s) => s.bookmarkId));
      for (const t of tabs)
        if (t.bookmarkId && ids.has(t.bookmarkId))
          links.set(t.uid, t.bookmarkId);
    }
    focusAfterChange.current = filtered.findIndex((s) => removing.has(s));
    setUndo({ before: entries, after, links });
  }
  function navigate(e: React.KeyboardEvent, from: number) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      setQ("");
      input.current?.focus();
      return;
    }
    if (from === -1 && e.key === "Enter" && filtered.length) {
      e.preventDefault();
      open(filtered[0]);
    }
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const next = from + (e.key === "ArrowDown" ? 1 : -1);
    if (next < 0) input.current?.focus();
    else
      list.current
        ?.querySelectorAll<HTMLButtonElement>(".snippet-open")
        [next]?.focus();
  }
  async function copy(s: Snippet) {
    try {
      await navigator.clipboard.writeText(s.query);
      notify("쿼리를 복사했습니다.");
    } catch {
      notify("클립보드에 복사할 수 없습니다.");
    }
  }
  return (
    <div className="side-inner">
      <div className="section-title">
        <h2>{history ? "실행 기록" : "저장한 쿼리"}</h2>
        <small className="snippet-count">{filtered.length}</small>
        <span className="spacer" />
        <IconBtn
          title={searching ? "검색 결과 삭제" : "모두 삭제"}
          disabled={!filtered.length}
          onClick={() => setDeleting(filtered)}
        >
          <Trash2 />
        </IconBtn>
      </div>
      <div className="search snippet-search">
        <Search size={14} />
        <input
          ref={input}
          aria-label="쿼리 검색"
          placeholder="이름, 연결, 쿼리 검색"
          onKeyDown={(e) => navigate(e, -1)}
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
        {q && (
          <IconBtn
            title="검색 지우기"
            onClick={() => {
              setQ("");
              input.current?.focus();
            }}
          >
            <X />
          </IconBtn>
        )}
      </div>
      <div className="tree" ref={list}>
        {!filtered.length && (
          <div className="snippet-empty">
            {history ? <History size={22} /> : <Bookmark size={22} />}
            <strong>
              {q
                ? "검색 결과가 없습니다"
                : history
                  ? "아직 실행한 쿼리가 없습니다"
                  : "저장한 쿼리가 없습니다"}
            </strong>
            {!q && (
              <p>
                {history
                  ? "이 세션에서 실행한 쿼리를 여기서 다시 열 수 있습니다."
                  : shortcut("콘솔에서 ⌘S로 자주 쓰는 쿼리를 저장하세요.")}
              </p>
            )}
          </div>
        )}
        {filtered.map((s, index) => {
          const p = profile(s.id)!;
          const db = [p.name, s.database].filter(Boolean).join(" · ");
          const query = s.query.trimStart();
          const diff = differences.get(query);
          const matched =
            terms[0] &&
            terms.some((term) => query.toLowerCase().includes(term));
          return (
            <div
              className="snippet"
              key={s.bookmarkId ?? [s.id, s.date, index].join("-")}
            >
              <button
                className="plain snippet-open"
                onClick={() => open(s)}
                title={
                  db +
                  (s.limit ? " · 최대 " + s.limit + "행" : "") +
                  "\n" +
                  s.query.slice(0, 1000)
                }
                onKeyDown={(e) => navigate(e, index)}
              >
                <b>
                  <Brand engine={p.engine} size={15} />
                  <span className="ell">
                    {history
                      ? timestamp(s.date)
                      : snippetPreview(s.label, terms)}
                  </span>
                  {s.issue && (
                    <span className="run-issue" title={s.issue.message}>
                      {s.issue.status}
                    </span>
                  )}
                  {history && s.ms != null && (
                    <small>
                      {s.result && s.result + " · "}
                      {s.ms} ms
                    </small>
                  )}
                  {!history && s.limit != null && (
                    <small>최대 {s.limit}행</small>
                  )}
                </b>
                <code>
                  {diff != null && query.length > 40 && !matched ? (
                    <>
                      <span className="ell">
                        {query.slice(0, Math.min(diff, 180))}
                      </span>
                      <span className="ell">
                        {aroundDifference(query, diff)}
                      </span>
                    </>
                  ) : (
                    snippetPreview(query, terms)
                  )}
                </code>
                <small>{snippetPreview(db, terms)}</small>
              </button>
              <IconBtn
                className="copy-snippet"
                title="쿼리 복사"
                onClick={() => copy(s)}
              >
                <Copy />
              </IconBtn>
              <IconBtn
                title="항목 삭제"
                onClick={() => (history ? remove([s]) : setDeleting([s]))}
              >
                <X />
              </IconBtn>
            </div>
          );
        })}
      </div>
      {undo && entries === undo.after ? (
        <div className="sidehint undo-snippet">
          <span role="status">
            {undo.before.length - entries.length}개 삭제됨
          </span>
          <button
            className="plain"
            onClick={() => {
              if (update(undo.before, undo.links)) {
                focusAfterChange.current = 0;
                setUndo(undefined);
              }
            }}
          >
            <Undo2 size={14} />
            되돌리기
          </button>
          <IconBtn
            title="되돌리기 닫기"
            onClick={() => {
              input.current?.focus();
              setUndo(undefined);
            }}
          >
            <X />
          </IconBtn>
        </div>
      ) : (
        <p className="sidehint">
          {history
            ? "이번 세션의 최근 실행 기록 100개"
            : shortcut("콘솔에서 ⌘S로 쿼리 저장")}
        </p>
      )}
      {deleting && (
        <Confirm
          title={kind + " 삭제"}
          body={
            deleting.length === 1 && !history ? (
              <>‘{deleting[0].label}’을 이 기기에서 삭제할까요?</>
            ) : searching ? (
              <>
                ‘{q.trim()}’ 검색 결과 {deleting.length}개만 삭제할까요?
              </>
            ) : (
              <>
                {kind} {deleting.length}개를 모두 삭제할까요?
              </>
            )
          }
          action={deleting.length + "개 삭제"}
          onCancel={() => setDeleting(undefined)}
          onOk={() => {
            remove(deleting);
            setDeleting(undefined);
          }}
        />
      )}
    </div>
  );
}

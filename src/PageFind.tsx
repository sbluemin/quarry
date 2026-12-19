import { shortcut } from "./platform";
import { useSearchInput } from "./useSearchInput";
import { useEffect, useLayoutEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CaseSensitive,
  Columns2,
  Equal,
  Search,
  X,
} from "lucide-react";
import { display, type GridData } from "./core";
import { grouped, groupedHit, numeric } from "./grid-summary";
import { IconBtn } from "./ui";
import type { Selection } from "./Grid";
import { jsonMatches } from "./jsonSearch";

export function PageFind({
  data,
  activeRow,
  thousands,
  entries,
  pending,
  onMatch,
  close,
}: {
  data: GridData;
  activeRow: number;
  thousands: readonly string[];
  entries?: string[];
  pending: boolean;
  onMatch: (hit: Selection | undefined, hasQuery?: boolean) => void;
  close: () => void;
}) {
  const [text, setText] = useState("");
  // Keep the options across page loads, but always start on the first hit
  // in a new page, even if it has just as many matches as the last one.
  const [position, setPosition] = useState({ data, index: 0 });
  const index = data === position.data ? position.index : 0;
  function setIndex(index: number) {
    setPosition({ data, index });
  }
  const [seq, setSeq] = useState(0);
  const input = useSearchInput(text);
  const [sensitive, setSensitive] = useState(false);
  const [exact, setExact] = useState(false);
  const [headers, setHeaders] = useState(false);
  const byColumn = headers && !entries;
  const query = sensitive ? text : text.toLowerCase();
  const searching = !!query && !entries && !byColumn;
  // Cache only while searching this page. Stringifying every nested document
  // on every keypress makes a large MongoDB page noticeably slower to edit.
  const values = useMemo(() => {
    if (!searching) return [];
    return data.rows.map((row) =>
      row.map((value) => {
        const cell = display(value);
        return sensitive ? cell : cell.toLowerCase();
      }),
    );
  }, [data, sensitive, searching]);
  const formatted = useMemo(() => {
    const visible = new Map<number, string[]>();
    if (values.length && thousands.length)
      data.columns.forEach((column, c) => {
        if (!numeric(column.kind) || !thousands.includes(column.name)) return;
        visible.set(
          c,
          values.map((row, r) =>
            data.documentMode && typeof data.rows[r][c] === "string"
              ? row[c]
              : grouped(row[c]),
          ),
        );
      });
    return visible;
  }, [values, data, thousands]);
  const matches = useMemo(() => {
    const hits: number[] = [];
    if (byColumn && query && data.rows.length) {
      data.columns.forEach(({ name }, col) => {
        const label = sensitive ? name : name.toLowerCase();
        if (exact ? label === query : label.includes(query)) hits.push(col);
      });
      return hits;
    }
    // A cell is one match even when both representations contain the term.
    const withSeparators = query.includes(",") && formatted.size;
    values.forEach((row, r) =>
      row.forEach((cell, c) => {
        const shown = withSeparators ? formatted.get(c)?.[r] : undefined;
        if (
          exact
            ? cell === query || shown === query
            : cell.includes(query) || shown?.includes(query)
        )
          hits.push(r * data.columns.length + c);
      }),
    );
    return hits;
  }, [
    values,
    formatted,
    data.columns,
    data.rows.length,
    query,
    exact,
    byColumn,
    sensitive,
  ]);
  const documents = useMemo(
    () => entries && jsonMatches(entries, text, sensitive),
    [entries, text, sensitive],
  );
  const n = documents?.count ?? matches.length;
  const current = Math.min(index, n - 1);
  useLayoutEffect(() => {
    input.current?.focus();
  }, []);
  useLayoutEffect(() => {
    if (documents) return onMatch(documents.at(current), !!text);
    const cell = matches[current],
      cols = data.columns.length;
    if (cell == null) return onMatch(undefined);
    if (byColumn)
      return onMatch({
        row: Math.min(activeRow, data.rows.length - 1),
        col: cell,
      });
    const row = Math.floor(cell / cols),
      col = cell % cols;
    const raw = values[row][col];
    onMatch({
      row,
      col,
      match: groupedHit(raw, formatted.get(col)?.[row] ?? raw, query),
    });
  }, [matches, documents, current, seq]);
  function step(by: number) {
    if (!n) return;
    setIndex((current + n + by) % n);
    setSeq((prev) => prev + 1);
  }
  return (
    <div className="page-find" role="search">
      <Search size={15} />
      <input
        aria-label="현재 페이지에서 찾기"
        ref={input}
        placeholder={
          entries
            ? "현재 페이지 JSON에서 찾기"
            : byColumn
              ? "열 이름으로 이동"
              : "현재 페이지에서 값 찾기"
        }
        value={text}
        spellCheck={false}
        onChange={(e) => {
          setText(e.target.value);
          setIndex(0);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === "Escape") {
            e.stopPropagation();
            close();
          }
          if (e.key === "Enter") {
            e.preventDefault();
            step(e.shiftKey ? -1 : 1);
          }
        }}
      />
      {!entries && (
        <button
          className={"plain find-columns" + (byColumn ? " on" : "")}
          title="현재 행에서 열 이름으로 이동"
          aria-pressed={byColumn}
          onClick={() => {
            setHeaders(!headers);
            setIndex(0);
            input.current?.focus();
          }}
        >
          <Columns2 size={14} />열 이름
        </button>
      )}
      <IconBtn
        title="대소문자 구분"
        aria-pressed={sensitive}
        className={sensitive ? "on" : ""}
        onClick={() => {
          setSensitive(!sensitive);
          setIndex(0);
          input.current?.focus();
        }}
      >
        <CaseSensitive />
      </IconBtn>
      {!entries && (
        <IconBtn
          title={byColumn ? "열 이름 전체 일치" : "셀 전체 일치"}
          aria-pressed={exact}
          className={exact ? "on" : ""}
          onClick={() => {
            setExact(!exact);
            setIndex(0);
            input.current?.focus();
          }}
        >
          <Equal />
        </IconBtn>
      )}
      <span role="status">
        {pending ? (
          "불러오는 중…"
        ) : (
          <>
            {byColumn
              ? "전체 " + data.columns.length.toLocaleString() + "열"
              : "현재 " + data.rows.length.toLocaleString() + "행"}
            {text &&
              (n
                ? " · " +
                  (current + 1).toLocaleString() +
                  " / " +
                  n.toLocaleString()
                : "에서 일치 없음")}
          </>
        )}
      </span>
      <IconBtn
        title={shortcut("이전 일치 항목 (⇧↵)")}
        disabled={!n}
        onClick={() => step(-1)}
      >
        <ArrowUp />
      </IconBtn>
      <IconBtn
        title={shortcut("다음 일치 항목 (↵)")}
        disabled={!n}
        onClick={() => step(1)}
      >
        <ArrowDown />
      </IconBtn>
      <IconBtn title="찾기 닫기 (Esc)" onClick={close}>
        <X />
      </IconBtn>
    </div>
  );
}

export function RunClock({ console }: { console: boolean }) {
  const [start] = useState(() => performance.now());
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(
      () => setElapsed(performance.now() - start),
      200,
    );
    return () => window.clearInterval(timer);
  }, [start]);
  return (
    <span className="run-clock">
      {console ? "명령 실행 중" : "데이터 불러오는 중"}{" "}
      {elapsed >= 400 && " · " + (elapsed / 1000).toFixed(1) + "초"}
    </span>
  );
}

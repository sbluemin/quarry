import { shortcut } from "./platform";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  CaseSensitive,
  Columns2,
  Copy,
  Equal,
  Search,
  X,
} from "lucide-react";
import { columnLabel, display, type GridData } from "./core";
import { grouped, groupedHit, numeric } from "./grid-summary";
import { IconBtn, ValueSearchInput } from "./ui";
import { CopyMatchedRows } from "./CopyMatchedRows";
import type { Selection } from "./Grid";
import { bounds } from "./resultState";
import { jsonMatches, literalSearch } from "./jsonSearch";
import "./page-find.css";

export function PageFind({
  initial = "",
  data,
  selection,
  thousands,
  entries,
  pending,
  onMatch,
  notify,
  close,
}: {
  initial?: string;
  data: GridData;
  selection?: Selection;
  thousands: readonly string[];
  entries?: string[];
  pending: boolean;
  onMatch: (
    hit: Selection | undefined,
    hasQuery?: boolean,
    matchedCells?: readonly number[],
  ) => void;
  notify: (message: string) => void;
  close: () => void;
}) {
  const [text, setText] = useState(initial);
  // Keep the options across page loads, but always start on the first hit
  // in a new page, even if it has just as many matches as the last one.
  const [position, setPosition] = useState({ data, index: 0 });
  const index = data === position.data ? position.index : 0;
  function setIndex(index: number) {
    setPosition({ data, index });
  }
  const [seq, setSeq] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const [sensitive, setSensitive] = useState(false);
  const [exact, setExact] = useState(false);
  const [headers, setHeaders] = useState(false);
  const byColumn = headers && !entries;
  // Freeze the chosen names before navigation replaces the grid selection.
  // Document pages may reorder or omit fields. Never widen to unrelated ones.
  const [scope, setScope] = useState<string[]>();
  const range = selection && bounds(selection);
  const scoped = !entries && !byColumn ? scope : undefined;
  const indices = useMemo(() => {
    const names = scoped && new Set(scoped);
    return data.columns.flatMap(({ name }, i) =>
      !names || names.has(name) ? [i] : [],
    );
  }, [data.columns, scoped]);
  const searching = !!text && !entries && !byColumn;
  // Only stringify the requested columns, once per page and scope.
  const values = useMemo(() => {
    if (!searching) return [];
    return data.rows.map((row) => indices.map((c) => display(row[c])));
  }, [data, indices, searching]);
  const formatted = useMemo(() => {
    const visible = new Map<number, string[]>();
    if (values.length && thousands.length)
      indices.forEach((c, i) => {
        const column = data.columns[c];
        if (!numeric(column.kind) || !thousands.includes(column.name)) return;
        visible.set(
          i,
          values.map((row, r) =>
            data.documentMode && typeof data.rows[r][c] === "string"
              ? row[i]
              : grouped(row[i]),
          ),
        );
      });
    return visible;
  }, [values, data, indices, thousands]);
  // Match on source strings. Lowercasing can change UTF-16 offsets (e.g. İ).
  const find = useMemo(
    () => (entries ? undefined : literalSearch(text, sensitive)),
    [entries, text, sensitive],
  );
  const { matches, matchingRows } = useMemo(() => {
    const matches: number[] = [];
    const matchingRows: number[] = [];
    if (!find || !data.rows.length) return { matches, matchingRows };
    const matchesText = (value: string) =>
      (!exact || value.length === text.length) && !!find(value);
    if (byColumn) {
      data.columns.forEach(({ name }, col) => {
        if (matchesText(name)) matches.push(col);
      });
      return { matches, matchingRows };
    }
    // Count a cell only once, even when both representations match.
    const withSeparators = text.includes(",") && formatted.size;
    // Absolute cell offsets are shared with the virtual grid. A row is
    // copied once, even when the query matches multiple columns in it.
    values.forEach((row, r) => {
      const before = matches.length;
      row.forEach((cell, i) => {
        const shown = withSeparators ? formatted.get(i)?.[r] : undefined;
        if (matchesText(cell) || (shown !== undefined && matchesText(shown)))
          matches.push(r * data.columns.length + indices[i]);
      });
      if (matches.length > before) matchingRows.push(r);
    });
    return { matches, matchingRows };
  }, [
    values,
    formatted,
    indices,
    data.columns,
    data.rows.length,
    text,
    exact,
    byColumn,
    find,
  ]);
  const documents = useMemo(
    () => entries && jsonMatches(entries, text, sensitive),
    [entries, text, sensitive],
  );
  const n = documents?.count ?? matches.length;
  const current = Math.min(index, n - 1);
  const [copying, setCopying] = useState(false);
  const canCopy = !pending && matchingRows.length > 0;
  useLayoutEffect(() => {
    if (!copying) input.current?.focus();
  }, [copying]);
  useLayoutEffect(() => {
    if (documents) return onMatch(documents.at(current), !!text);
    const cell = matches[current];
    if (cell == null) return onMatch(undefined);
    if (byColumn)
      return onMatch({
        row: Math.min(selection?.row ?? 0, data.rows.length - 1),
        col: cell,
      });
    const row = Math.floor(cell / data.columns.length);
    const col = cell % data.columns.length;
    const i = indices.indexOf(col);
    const raw = values[row][i];
    const shown = formatted.get(i)?.[row] ?? raw;
    const hit = find?.(raw);
    onMatch(
      {
        row,
        col,
        match:
          shown === raw
            ? hit
            : (find?.(shown) ??
              (hit && groupedHit(raw, shown, raw.slice(hit.start, hit.end)))),
      },
      true,
      matches,
    );
  }, [matches, documents, current, seq]);
  function step(by: number) {
    if (!n) return;
    setIndex((current + n + by) % n);
    setSeq((prev) => prev + 1);
  }
  const scopeLabel =
    scoped &&
    (scoped.length === 1
      ? columnLabel(scoped[0])
      : columnLabel(scoped[0]) +
        " … " +
        columnLabel(scoped[scoped.length - 1]));
  return (
    <>
      <div className="page-find" role="search">
        <div className="find-field">
          <Search size={15} />
          <ValueSearchInput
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
            onChange={(e) => {
              setText(e.target.value);
              setIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (
                canCopy &&
                e.shiftKey &&
                (e.ctrlKey || e.metaKey) &&
                e.key.toLowerCase() === "c"
              ) {
                e.preventDefault();
                setCopying(true);
              }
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
        </div>
        {!entries && !byColumn && (
          <button
            className="plain find-columns find-scope"
            aria-label={scopeLabel ? "선택 열만 · " + scopeLabel : "선택 열만"}
            aria-pressed={!!scoped}
            disabled={!scoped && !range}
            title={
              scoped
                ? scoped.map(columnLabel).join(", ") + " · 전체 열로 전환"
                : "표에서 선택한 열만 현재 페이지의 모든 행에서 찾기"
            }
            onClick={() => {
              setScope(
                !scoped && range
                  ? data.columns
                      .slice(range.left, range.right + 1)
                      .map((c) => c.name)
                  : undefined,
              );
              setIndex(0);
              input.current?.focus();
            }}
          >
            {scoped ? (
              <>
                <b className="ell">{scopeLabel}</b>
                <X size={12} />
              </>
            ) : (
              "선택 열만"
            )}
          </button>
        )}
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
        <span role="status" className={text && !n && !pending ? "no-hit" : ""}>
          {pending ? (
            "불러오는 중…"
          ) : (
            <>
              <span className="find-extent">
                {scoped
                  ? indices.length.toLocaleString() + "열"
                  : byColumn
                    ? "전체 " + data.columns.length.toLocaleString() + "열"
                    : "현재 " + data.rows.length.toLocaleString() + "행"}
              </span>
              {text &&
                (n ? (
                  <>
                    <span className="find-extent"> · </span>
                    <strong>
                      {(current + 1).toLocaleString()} / {n.toLocaleString()}
                    </strong>
                  </>
                ) : (
                  <>
                    <span className="find-extent">에서 </span>일치 없음
                  </>
                ))}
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
        {!entries && !byColumn && (
          <button
            className="plain copy-matches"
            aria-label="일치 행 복사"
            title={shortcut("현재 페이지의 일치 행에서 열을 골라 복사 (⇧⌘C)")}
            disabled={!canCopy}
            onClick={() => setCopying(true)}
          >
            <Copy size={14} />
            <span>일치 행 복사</span>
          </button>
        )}
        <IconBtn title="찾기 닫기 (Esc)" onClick={close}>
          <X />
        </IconBtn>
      </div>
      {copying && canCopy && (
        <CopyMatchedRows
          data={data}
          rows={matchingRows}
          text={text}
          close={() => setCopying(false)}
          notify={notify}
        />
      )}
    </>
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

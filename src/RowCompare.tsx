import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Copy, GitCompareArrows, Maximize2, Search, X } from "lucide-react";
import { columnLabel, copy } from "./core";
import { FullValue } from "./FullValue";
import { literalSearch, type LiteralSearch } from "./jsonSearch";
import { shortcut } from "./platform";
import { useSearchInput } from "./useSearchInput";
import { Brand, IconBtn, Modal } from "./ui";
import {
  compareRows,
  comparisonJson,
  comparisonPreview,
  comparisonAnchor,
  rawValue,
  visibleFields,
  type ComparisonScope,
  type ComparedValue,
  type Snapshot,
} from "./rowSnapshot";
import "./row-compare.css";

function Origin({
  label,
  row,
  anchor,
  showRun,
}: {
  label: string;
  row: Snapshot;
  anchor: ReturnType<typeof comparisonAnchor>;
  showRun: boolean;
}) {
  const path = [row.database, row.title].filter(Boolean).join(" › ");
  const run =
    showRun && row.run
      ? "실행 " +
        row.run.number +
        " · " +
        new Date(row.run.completedAt).toLocaleTimeString("ko-KR", {
          hour12: false,
        })
      : "";
  const identity = columnLabel(anchor.name) + " = " + anchor.text.slice(0, 220);
  const title =
    anchor.name === row.column
      ? identity
      : identity + " · 원본 표의 열 " + columnLabel(row.column);
  return (
    <th scope="col">
      <div className="compare-origin">
        <Brand engine={row.engine} size={15} />
        <b className="ell" title={row.connection}>
          {row.connection}
        </b>
        <span className="origin-number">
          {label} · {row.number.toLocaleString()}행
        </span>
      </div>
      <small title={[path, run].filter(Boolean).join(" · ")}>
        {path}
        {run && " · " + run}
      </small>
      <code className="compare-identity ell" title={title}>
        {identity}
      </code>
    </th>
  );
}

type Expanded = {
  name: string;
  value: unknown;
  initialHit?: { start: number; end: number };
};

function Value({
  field,
  text,
  change,
  label,
  find,
  expand,
  notify,
}: {
  field?: ComparedValue;
  text: string;
  change?: { prefix: number; suffix: number };
  label: string;
  find?: LiteralSearch;
  expand: (expanded: Expanded) => void;
  notify: (s: string) => void;
}) {
  const preview = comparisonPreview(text, change, find);
  return (
    <td>
      {field?.value == null || field.value === "" ? (
        <em>{text}</em>
      ) : (
        <code className={field.numeric ? "number" : ""} title={field.kind}>
          {preview.before}
          {preview.mark && <mark>{preview.mark}</mark>}
          {preview.after}
        </code>
      )}
      {field && preview.expandable && (
        <button
          className="plain compare-expand"
          aria-label={label + " 전체 보기"}
          onClick={(e) => {
            e.currentTarget.focus({ preventScroll: true });
            expand({
              name: label,
              value: field.value,
              initialHit: rawValue(field) === text ? preview.hit : undefined,
            });
          }}
        >
          <Maximize2 size={12} /> 전체 보기
        </button>
      )}
      {field && (
        <IconBtn
          title={label + " 복사"}
          onClick={() => copy(rawValue(field), notify, label + " 복사됨")}
        >
          <Copy />
        </IconBtn>
      )}
    </td>
  );
}

const labels = {
  all: "전체",
  different: "값 다름",
  single: "한쪽에만",
  format: "표기만 다름",
};

export function RowCompare({
  base,
  current,
  replace,
  close,
}: {
  base: Snapshot;
  current: Snapshot;
  replace: (row?: Snapshot) => void;
  close: () => void;
}) {
  const fields = useMemo(() => compareRows(base, current), [base, current]);
  const showRun =
    base.tab === current.tab && base.run?.number !== current.run?.number;
  const counts = useMemo(
    () => ({
      all: fields.length,
      different: fields.filter((f) => f.state === "different").length,
      single: fields.filter((f) => f.state === "single").length,
      format: fields.filter((f) => f.state === "format").length,
    }),
    [fields],
  );
  const [scope, setScope] = useState<ComparisonScope>(
    counts.different
      ? "different"
      : counts.single
        ? "single"
        : counts.format
          ? "format"
          : "all",
  );
  const [term, setTerm] = useState("");
  const [expanded, setExpanded] = useState<Expanded>();
  const query = term.trim();
  const find = useMemo(() => literalSearch(query), [query]);
  const input = useSearchInput(term);
  const scroll = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => input.current?.focus(), []);
  // Search both sides, including fields hidden by the initial difference view.
  const [narrow, setNarrow] = useState<ComparisonScope>("all");
  const active = query ? narrow : scope;
  const visible = useMemo(
    () => visibleFields(fields, active, find),
    [fields, active, find],
  );
  const [receipt, setReceipt] = useState<{ text: string }>();
  const notify = (text: string) => {
    setCleared(0);
    setReceipt({ text });
  };
  const [checked, setChecked] = useState(() => new Set<string>());
  const [cleared, setCleared] = useState(0);
  const selected = useMemo(
    () => visible.filter((row) => checked.has(row.name)),
    [visible, checked],
  );
  const all = selected.length > 0 && selected.length === visible.length;
  // A filtered child path (customer.city) must never expand back into
  // the whole parent document when the search is cleared.
  useLayoutEffect(() => {
    if (selected.length === checked.size) return;
    setCleared((count) => count + checked.size - selected.length);
    setChecked(new Set(selected.map((row) => row.name)));
  }, [selected, checked]);
  function search(next: string) {
    // A count spans the keystrokes of one search, never previous views.
    if (!query || !next.trim().startsWith(query)) setCleared(0);
    if (!query) setNarrow("all");
    setTerm(next);
  }
  function toggle(names: string[], include: boolean) {
    setCleared(0);
    setReceipt(undefined);
    setChecked((previous) => {
      const next = new Set(previous);
      for (const name of names) {
        if (include) next.add(name);
        else next.delete(name);
      }
      return next;
    });
  }
  function copyChecked() {
    if (selected.length)
      void copy(
        comparisonJson(selected),
        notify,
        selected.length + "개 필드 JSON 복사됨",
      );
  }
  useEffect(() => {
    if (!receipt) return;
    const id = window.setTimeout(() => setReceipt(undefined), 1800);
    return () => window.clearTimeout(id);
  }, [receipt]);
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
    setReceipt(undefined);
  }, [active, query]);
  return (
    <>
      <Modal
        title="행 비교"
        icon={<GitCompareArrows size={17} />}
        close={close}
        wide
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (
            (e.ctrlKey || e.metaKey) &&
            e.shiftKey &&
            e.key.toLowerCase() === "c"
          ) {
            e.preventDefault();
            copyChecked();
            return;
          }
          if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
            e.preventDefault();
            input.current?.focus();
            input.current?.select();
          } else if (e.key === "Escape" && term) {
            e.preventDefault();
            search("");
            input.current?.focus();
          }
        }}
      >
        <section className="row-compare">
          <div className="compare-tools">
            <label className="compare-search">
              <Search size={14} />
              <input
                ref={input}
                aria-label="비교할 필드명 또는 값 찾기"
                placeholder="필드명 또는 값 찾기"
                value={term}
                onKeyDown={(e) => {
                  if (
                    e.key !== "Enter" ||
                    !query ||
                    visible.length !== 1 ||
                    e.nativeEvent.isComposing ||
                    e.metaKey ||
                    e.altKey ||
                    e.ctrlKey ||
                    e.shiftKey
                  )
                    return;
                  e.preventDefault();
                  if (!e.repeat) toggle([visible[0].name], !selected.length);
                }}
                onChange={(e) => search(e.target.value)}
              />
              {term && (
                <IconBtn
                  title="검색 지우기"
                  onClick={() => {
                    search("");
                    input.current?.focus();
                  }}
                >
                  <X />
                </IconBtn>
              )}
            </label>
            <span className="spacer" />
            {query ? (
              <span role="status">
                {visible.length}개 일치
                {visible.length === 1 && (
                  <>
                    {" "}
                    · {shortcut("↵")} {selected.length ? "선택 해제" : "선택"}
                  </>
                )}
              </span>
            ) : active === "different" && fields.some((f) => f.paths) ? (
              <span role="status">변경 경로 {visible.length}곳</span>
            ) : !counts.different && !counts.single && !counts.format ? (
              <span role="status">모든 필드가 같습니다</span>
            ) : (
              counts.single === counts.all && (
                <span role="status">이름이 같은 필드가 없습니다</span>
              )
            )}
            {counts.different || counts.single || counts.format ? (
              <div className="segments" role="group" aria-label="표시할 필드">
                {(["all", "different", "single", "format"] as const).map(
                  (s) =>
                    counts[s] > 0 && (
                      <button
                        key={s}
                        aria-pressed={s === active}
                        className={s === active ? "sel" : ""}
                        onClick={() => {
                          if (s !== active) setCleared(0);
                          if (query) setNarrow(s);
                          else setScope(s);
                        }}
                      >
                        {labels[s]} {counts[s]}
                      </button>
                    ),
                )}
              </div>
            ) : null}
          </div>
          <div
            className="compare-scroll"
            tabIndex={0}
            ref={scroll}
            onFocus={(event) => {
              // Native Tab scrolling can leave a focused control under sticky
              // headers. Reveal the row and its label before Enter copies it.
              // Pointer focus happens on mouse-down. Scrolling then can
              // move the button out from under the pointer before mouse-up.
              if (!event.target.matches(":focus-visible")) return;
              const row = event.target.closest("tbody tr");
              if (!row) return;
              const area = event.currentTarget;
              const head = area.querySelector("thead th")!;
              const top = head.getBoundingClientRect().bottom;
              const bottom =
                area.getBoundingClientRect().top + area.clientHeight;
              const rect = row.getBoundingClientRect();
              const target =
                rect.height <= bottom - top
                  ? rect
                  : event.target.getBoundingClientRect();
              if (target.top < top)
                area.scrollTop -= Math.ceil(top - target.top);
              else if (target.bottom > bottom)
                area.scrollTop += Math.ceil(target.bottom - bottom);
            }}
          >
            <table aria-label="필드별 비교">
              <thead>
                <tr>
                  <th scope="col">
                    <label className="compare-field">
                      <input
                        type="checkbox"
                        aria-label="표시된 필드 모두 선택"
                        disabled={!visible.length}
                        ref={(el) => {
                          if (el) el.indeterminate = !all && !!selected.length;
                        }}
                        checked={all}
                        onChange={(e) =>
                          toggle(
                            visible.map((row) => row.name),
                            e.target.checked,
                          )
                        }
                      />
                      필드
                    </label>
                  </th>
                  <Origin
                    label="기준"
                    row={base}
                    anchor={comparisonAnchor(base, fields, "left")}
                    showRun={showRun}
                  />
                  <Origin
                    label="현재"
                    row={current}
                    anchor={comparisonAnchor(current, fields, "right")}
                    showRun={showRun}
                  />
                </tr>
              </thead>
              <tbody>
                {!visible.length && (
                  <tr>
                    <td colSpan={3} className="compare-none">
                      일치하는 필드가 없습니다.
                    </td>
                  </tr>
                )}
                {visible.map(
                  ({ name, left, right, a, b, state, change, occurrence }) => (
                    <tr key={name} className={state}>
                      <th scope="row">
                        <label className="compare-field">
                          <input
                            type="checkbox"
                            checked={checked.has(name)}
                            aria-label={columnLabel(name) + " 선택"}
                            onChange={(e) => toggle([name], e.target.checked)}
                          />
                          <span>
                            {columnLabel(name)}
                            {state === "format" && active !== "format" && (
                              <small className="source-label">
                                표기만 다름
                              </small>
                            )}
                            {occurrence && (
                              <small
                                className="source-label"
                                title="이름이 같은 열은 결과에 나온 순서로 비교합니다"
                              >
                                {columnLabel(
                                  left?.originalName ??
                                    right?.originalName ??
                                    name,
                                )}{" "}
                                · {occurrence}번째
                              </small>
                            )}
                          </span>
                        </label>
                      </th>
                      <Value
                        field={left}
                        text={a}
                        change={change}
                        find={find}
                        expand={setExpanded}
                        label={"기준 " + columnLabel(name)}
                        notify={notify}
                      />
                      <Value
                        field={right}
                        text={b}
                        change={change}
                        find={find}
                        expand={setExpanded}
                        label={"현재 " + columnLabel(name)}
                        notify={notify}
                      />
                    </tr>
                  ),
                )}
              </tbody>
            </table>
          </div>
        </section>
        <footer>
          {receipt ? (
            <span role="status" className="compare-time ell">
              {receipt.text}
            </span>
          ) : cleared ? (
            <span role="status" className="compare-time ell">
              숨겨진 필드 {cleared}개 선택 해제
            </span>
          ) : (
            <span
              className="compare-time"
              title={new Date(base.savedAt).toLocaleString()}
            >
              비교 기준 지정 ·{" "}
              {new Date(base.savedAt).toLocaleTimeString("ko-KR")}
            </span>
          )}
          <span className="spacer" />
          <button className="plain" onClick={() => replace()}>
            기준 해제
          </button>
          <button onClick={() => replace(current)}>현재 행을 기준으로</button>
          <button
            disabled={!selected.length}
            className="primary"
            title={shortcut(
              "표시된 필드 중 선택한 기준값과 현재 값만 복사 (⇧⌘C)",
            )}
            onClick={copyChecked}
          >
            <Copy size={14} />
            선택 {selected.length ? selected.length + "개 " : ""}JSON 복사
          </button>
        </footer>
      </Modal>
      {expanded && (
        <FullValue
          {...expanded}
          initialSearch={term.trim()}
          close={() => setExpanded(undefined)}
        />
      )}
    </>
  );
}

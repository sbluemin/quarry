import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronUp,
  Copy,
  CornerDownLeft,
  GitCompareArrows,
  Maximize2,
  Pencil,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { copy, display, pretty, type GridData } from "./core";
import { formatJson } from "./formatJson";
import { Highlighted } from "./JsonResult";
import { jsonMatches } from "./jsonSearch";
import { shortcut } from "./platform";
import type { Selection } from "./Grid";
import type { GridLayout } from "./resultLayout";
import type { RowAction } from "./rowSnapshot";
import { IconBtn, Modal } from "./ui";

function formattedValue(value: unknown) {
  if (value && typeof value === "object") return pretty(value);
  if (typeof value === "string" && /^\s*[\[{]/.test(value)) {
    try {
      return formatJson(value);
    } catch {
      // Text columns can also start with a bracket.
    }
  }
}

// A search hit can be beyond the visible preview. Keep context around the
// match and only build the full formatted document when the user opens it.
function previewFor(value: unknown, filter: string) {
  const raw = display(value);
  const prettyText = raw.length <= 240 ? formattedValue(value) : undefined;
  const text =
    prettyText && (!filter || prettyText.toLowerCase().includes(filter))
      ? prettyText
      : raw;
  const match = filter ? text.toLowerCase().indexOf(filter) : -1;
  let from = text.length <= 240 ? 0 : Math.max(0, match - 80);
  let snippet = text
    .slice(from, from + 240)
    .split("\n", 8)
    .join("\n");
  if (match >= from + snippet.length) {
    from = match;
    snippet = text
      .slice(from, from + 240)
      .split("\n", 8)
      .join("\n");
  }
  const more = from + snippet.length < text.length;
  return {
    expandable: !!prettyText || from > 0 || more,
    content: (
      <>
        {from > 0 && "…"}
        {match < 0 ? (
          snippet
        ) : (
          <>
            {snippet.slice(0, match - from)}
            <mark>
              {snippet.slice(match - from, match - from + filter.length)}
            </mark>
            {snippet.slice(match - from + filter.length)}
          </>
        )}
        {more && "…"}
      </>
    ),
  };
}

export function Inspector({
  layout,
  data,
  sel,
  select,
  jump,
  compare,
  close,
  edit,
  remove,
  removeLabel = "행 삭제",
  notify,
  number,
}: {
  layout?: GridLayout;
  data: GridData;
  sel: Selection;
  select: (s: Selection) => void;
  jump: (col: number) => void;
  compare?: RowAction;
  close: () => void;
  edit?: () => void;
  remove?: () => void;
  removeLabel?: string;
  notify: (message: string) => void;
  number: number;
}) {
  const row = data.rows[sel.row];
  const [term, setTerm] = useState(layout?.search ?? "");
  useLayoutEffect(() => {
    if (layout) layout.search = term;
  }, [layout, term]);
  const [expanded, setExpanded] = useState<number>();
  const input = useRef<HTMLInputElement>(null);
  const filter = term.trim().toLowerCase();
  const highlighted = useRef<HTMLElement>(null);
  const fields = useMemo(
    () =>
      data.columns
        .map((c, i) => ({ c, i, value: row[i] }))
        .filter(
          ({ c, value }) =>
            !filter ||
            c.name.toLowerCase().includes(filter) ||
            display(value).toLowerCase().includes(filter),
        ),
    [row, data.columns, filter],
  );
  const target = filter && fields.length === 1 ? fields[0].i : undefined;
  useLayoutEffect(() => {
    const field = highlighted.current;
    if (!field) return;
    const area = field.parentElement!;
    const top =
      field.getBoundingClientRect().top - area.getBoundingClientRect().top;
    if (top < 0 || field.offsetHeight > area.clientHeight)
      area.scrollTop += top;
    else if (top + field.offsetHeight > area.clientHeight)
      area.scrollTop += top + field.offsetHeight - area.clientHeight;
  }, [sel.row, sel.col, filter]);
  return (
    <section
      className="inspector"
      aria-label="행 상세"
      onKeyDown={(e) => {
        if (
          e.defaultPrevented ||
          e.nativeEvent.isComposing ||
          (e.target as HTMLElement).closest("dialog")
        )
          return;
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
          e.preventDefault();
          input.current?.focus();
          input.current?.select();
        }
      }}
    >
      <div>
        <strong className="ell" title={"행 상세 · " + number}>
          행 상세 · {number}
        </strong>
        <IconBtn
          title="이전 행"
          disabled={sel.row === 0}
          onClick={() =>
            select({ row: sel.row - 1, col: sel.col, reveal: true })
          }
        >
          <ChevronUp />
        </IconBtn>
        <IconBtn
          title="다음 행"
          disabled={sel.row === data.rows.length - 1}
          onClick={() =>
            select({ row: sel.row + 1, col: sel.col, reveal: true })
          }
        >
          <ChevronDown />
        </IconBtn>
        <span className="spacer" />
        {compare && (
          <IconBtn
            title={shortcut(compare.label + " (표에서 ⇧↵)")}
            aria-label={compare.label}
            onClick={compare.run}
          >
            <GitCompareArrows />
          </IconBtn>
        )}
        {edit && (
          <IconBtn title="행 편집" onClick={edit}>
            <Pencil />
          </IconBtn>
        )}
        {remove && (
          <IconBtn title={removeLabel} onClick={remove}>
            <Trash2 />
          </IconBtn>
        )}
        <IconBtn title="상세 닫기" onClick={close}>
          <X />
        </IconBtn>
      </div>
      <label className="inspect-search">
        <Search size={14} />
        <input
          ref={input}
          type="text"
          aria-label="필드명 또는 값 찾기"
          placeholder="필드명 또는 값 찾기"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter" && target !== undefined) {
              e.preventDefault();
              if (!e.repeat) jump(target);
            }
            if (e.key === "Escape" && term) {
              e.preventDefault();
              e.stopPropagation();
              setTerm("");
            }
          }}
        />
        <small>
          {filter ? fields.length + " / " : ""}
          {data.columns.length}
        </small>
        {term && (
          <IconBtn
            title="필드 검색 지우기"
            onClick={() => {
              setTerm("");
              input.current?.focus();
            }}
          >
            <X />
          </IconBtn>
        )}
      </label>
      <article>
        {!fields.length && <p>일치하는 필드가 없습니다.</p>}
        {fields.map(({ c, i, value }) => {
          const preview = previewFor(value, filter);
          return (
            <section
              key={i}
              aria-current={i === sel.col}
              ref={i === sel.col ? highlighted : undefined}
            >
              <div>
                <button
                  className="plain field-jump"
                  aria-label={c.name + " 셀로 이동"}
                  title={
                    c.name + " 셀로 이동" + (target === i ? " (Enter)" : "")
                  }
                  onClick={() => jump(i)}
                >
                  <b className="ell">{c.name}</b>
                  {target === i && <CornerDownLeft size={12} />}
                </button>
                <small title={c.kind}>{c.kind}</small>
                <span className="spacer" />
                {preview.expandable && (
                  <IconBtn
                    title={c.name + " 전체 보기"}
                    onClick={(e) => {
                      e.currentTarget.focus({ preventScroll: true });
                      setExpanded(i);
                    }}
                  >
                    <Maximize2 />
                  </IconBtn>
                )}
                <IconBtn
                  title={c.name + " 복사"}
                  onClick={() => copy(display(value), notify)}
                >
                  <Copy />
                </IconBtn>
              </div>
              <pre className={value == null || value === "" ? "null" : ""}>
                {value === undefined
                  ? "필드 없음"
                  : value === ""
                    ? "빈 문자열"
                    : preview.content}
              </pre>
            </section>
          );
        })}
      </article>
      {expanded !== undefined && (
        <FullValue
          name={data.columns[expanded].name}
          value={row[expanded]}
          initialSearch={term.trim()}
          close={() => setExpanded(undefined)}
          notify={notify}
        />
      )}
    </section>
  );
}

function FullValue({
  name,
  value,
  initialSearch,
  close,
  notify,
}: {
  name: string;
  value: unknown;
  initialSearch: string;
  close: () => void;
  notify: (message: string) => void;
}) {
  const raw = useMemo(
    () => (typeof value === "object" ? JSON.stringify(value) : display(value)),
    [value],
  );
  const formatted = useMemo(() => formattedValue(value), [value]);
  // Only a value match can require the compact form (e.g. '"sku":"A"').
  // A filter on the field name alone keeps structured documents expanded.
  const initial = initialSearch.toLowerCase();
  const [format, setFormat] = useState(
    () =>
      typeof value === "object" &&
      (!initial ||
        !raw.toLowerCase().includes(initial) ||
        !!formatted?.toLowerCase().includes(initial)),
  );
  const [wrap, setWrap] = useState(true);
  const text = format && formatted ? formatted : raw;
  const [term, setTerm] = useState(() =>
    initialSearch && text.toLowerCase().includes(initialSearch.toLowerCase())
      ? initialSearch
      : "",
  );
  const [finding, setFinding] = useState(false);
  const [index, setIndex] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLPreElement>(null);
  const matches = useMemo(() => jsonMatches([text], term, false), [text, term]);
  const count = matches?.count ?? 0;
  const position = Math.min(index, Math.max(count - 1, 0));
  const hit = useMemo(() => matches?.at(position)?.match, [matches, position]);
  const move = (step: number) => {
    if (count) setIndex((position + step + count) % count);
  };
  function openSearch() {
    setFinding(true);
    search.current?.focus();
    search.current?.select();
  }
  function closeSearch() {
    setFinding(false);
    setTerm("");
    setIndex(0);
    content.current?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (finding) {
      search.current?.focus();
      search.current?.select();
    }
  }, [finding]);
  useLayoutEffect(() => {
    const mark = content.current?.querySelector("mark");
    mark?.scrollIntoView({ block: "center", inline: "nearest" });
  }, [hit, wrap, finding]);
  return (
    <Modal
      title="필드 전체 보기"
      close={close}
      wide
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
          e.preventDefault();
          openSearch();
        } else if (finding && e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          closeSearch();
        }
      }}
    >
      <section className="full-value">
        <div>
          <strong className="ell" title={name}>
            {name}
          </strong>
          <span className="spacer" />
          <IconBtn
            title={shortcut("값에서 찾기 (⌘F)")}
            aria-pressed={finding}
            onClick={finding ? closeSearch : openSearch}
          >
            <Search />
          </IconBtn>
          {formatted && (
            <button
              className="plain"
              aria-pressed={format}
              onClick={() => setFormat(!format)}
            >
              JSON 정렬
            </button>
          )}
          <button
            className="plain"
            aria-pressed={wrap}
            onClick={() => setWrap(!wrap)}
          >
            줄 바꿈
          </button>
          <button className="plain" onClick={() => copy(raw, notify)}>
            <Copy size={14} />
            원문 복사
          </button>
        </div>
        {finding && (
          <div className="value-find" role="search" aria-label="필드 내용 검색">
            <input
              ref={search}
              aria-label="값에서 찾기"
              placeholder="값에서 찾기"
              value={term}
              onChange={(e) => {
                setTerm(e.target.value);
                setIndex(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  move(e.shiftKey ? -1 : 1);
                }
              }}
            />
            <span role="status">
              {term && (count ? position + 1 + " / " + count : "일치 없음")}
            </span>
            <IconBtn
              title="이전 일치"
              disabled={!count}
              onClick={() => move(-1)}
            >
              <ChevronUp />
            </IconBtn>
            <IconBtn
              title="다음 일치"
              disabled={!count}
              onClick={() => move(1)}
            >
              <ChevronDown />
            </IconBtn>
            <IconBtn title="검색 닫기" onClick={closeSearch}>
              <X />
            </IconBtn>
          </div>
        )}
        <pre
          ref={content}
          className="query-preview"
          data-format={formatted ? "json" : undefined}
          tabIndex={0}
          style={{ whiteSpace: wrap ? "pre-wrap" : "pre" }}
        >
          <Highlighted text={text} hit={hit} json={!!formatted} />
        </pre>
      </section>
    </Modal>
  );
}

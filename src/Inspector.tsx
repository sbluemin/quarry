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
import { columnLabel, copy, display, type GridData } from "./core";
import { formattedValue, FullValue } from "./FullValue";
import { literalSearch, type LiteralSearch } from "./jsonSearch";
import { shortcut } from "./platform";
import { useSearchInput } from "./useSearchInput";
import type { Selection } from "./Grid";
import type { GridLayout } from "./resultLayout";
import type { RowAction } from "./rowSnapshot";
import { IconBtn } from "./ui";

// A search hit can be beyond the visible preview. Keep context around the
// match and only build the full formatted document when the user opens it.
function previewFor(value: unknown, filter?: LiteralSearch) {
  const raw = display(value);
  const prettyText = raw.length <= 240 ? formattedValue(value) : undefined;
  // Keep the field title and a hit near the end of a nested receipt together
  // even when the console leaves very little height for the inspector.
  const text = prettyText && !filter ? prettyText : raw;
  const hit = filter?.(text);
  const match = hit?.start ?? -1;
  const length = hit ? hit.end - hit.start : 0;
  const context = match < 0 ? 240 : 108;
  let from = text.length <= context ? 0 : Math.max(0, match - 32);
  if (match >= 0) from = Math.max(from, text.lastIndexOf("\n", match - 1) + 1);
  let snippet = text
    .slice(from, from + context)
    .split("\n", 8)
    .join("\n");
  if (match >= from + snippet.length) {
    from = match;
    snippet = text
      .slice(from, from + context)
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
            <mark>{snippet.slice(match - from, match - from + length)}</mark>
            {snippet.slice(match - from + length)}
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
  const input = useSearchInput(term);
  const filter = useMemo(() => literalSearch(term.trim()), [term]);
  const article = useRef<HTMLElement>(null);
  const highlighted = useRef<HTMLElement>(null);
  const fields = useMemo(
    () =>
      data.columns
        .map((c, i) => ({ c, i, value: row[i] }))
        .filter(
          ({ c, value }) => !filter || filter(c.name) || filter(display(value)),
        ),
    [row, data.columns, filter],
  );
  const target = filter && fields.length === 1 ? fields[0].i : undefined;
  useLayoutEffect(() => {
    if (filter && article.current) article.current.scrollTop = 0;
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
      <article ref={article}>
        {!fields.length && <p>일치하는 필드가 없습니다.</p>}
        {fields.map(({ c, i, value }) => {
          const preview = previewFor(value, filter);
          const label = columnLabel(c.name);
          return (
            <section
              key={i}
              aria-current={i === sel.col}
              ref={i === sel.col ? highlighted : undefined}
            >
              <div>
                <button
                  className="plain field-jump"
                  aria-label={label + " 셀로 이동"}
                  title={
                    label + " 셀로 이동" + (target === i ? " (Enter)" : "")
                  }
                  onClick={() => jump(i)}
                >
                  <b className="ell">{label}</b>
                  {target === i && <CornerDownLeft size={12} />}
                </button>
                <small title={c.kind}>{c.kind}</small>
                <span className="spacer" />
                {preview.expandable && (
                  <IconBtn
                    title={label + " 전체 보기"}
                    onClick={(e) => {
                      e.currentTarget.focus({ preventScroll: true });
                      setExpanded(i);
                    }}
                  >
                    <Maximize2 />
                  </IconBtn>
                )}
                <IconBtn
                  title={label + " 복사"}
                  onClick={(e) => {
                    e.currentTarget.focus({ preventScroll: true });
                    void copy(display(value), notify);
                  }}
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
          name={columnLabel(data.columns[expanded].name)}
          value={row[expanded]}
          initialSearch={term.trim()}
          close={() => setExpanded(undefined)}
        />
      )}
    </section>
  );
}

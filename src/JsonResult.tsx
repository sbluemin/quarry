import {
  memo,
  Fragment,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Copy, LocateFixed } from "lucide-react";
import { copy } from "./core";
import { useResultScroll, type ResultPosition } from "./resultLayout";
import type { TextHit } from "./SearchPreview";
import { shortcut } from "./platform";
import { singleRecord } from "./jsonSearch";
import "./json-result.css";

// The input is already serialized JSON. Tokenize the original text rather
// than decoding it again, so escapes, field order and exact numbers survive.
export const Highlighted = memo(function Highlighted({
  text,
  hit,
  json = true,
}: {
  text: string;
  hit?: TextHit;
  json?: boolean;
}) {
  const result: ReactNode[] = [];
  function fragment(from: number, to: number) {
    if (!hit || hit.start >= to || hit.end <= from || from === to)
      return text.slice(from, to);
    const start = Math.max(from, hit.start),
      end = Math.min(to, hit.end);
    return (
      <Fragment key={"hit-" + from}>
        {text.slice(from, start)}
        <mark>{text.slice(start, end)}</mark>
        {text.slice(end, to)}
      </Fragment>
    );
  }
  if (!json) return fragment(0, text.length);
  const property = /\s*:/y;
  let start = 0;
  for (const match of text.matchAll(
    /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/g,
  )) {
    const token = match[0];
    const end = match.index + token.length;
    property.lastIndex = end;
    const kind = token.startsWith('"')
      ? property.test(text)
        ? "name"
        : "string"
      : /[a-z]/.test(token[0])
        ? "keyword"
        : "number";
    result.push(
      fragment(start, match.index),
      <span key={match.index} className={"query-" + kind}>
        {fragment(match.index, end)}
      </span>,
    );
    start = end;
    if (result.length >= 10000) break;
  }
  result.push(fragment(start, text.length));
  return result;
});

export function JsonResult({
  layout,
  text,
  entries,
  match,
  select,
  row,
  offset,
  notify,
}: {
  layout?: ResultPosition;
  text: string;
  entries: string[];
  match?: { row: number; match?: TextHit; seq: number };
  select?: (row: number) => void;
  row?: number;
  offset: number;
  notify: (message: string) => void;
}) {
  const root = useResultScroll<HTMLDivElement>(layout);
  const bar = useRef<HTMLElement>(null);
  const clicked = useRef<number | null>(null);
  const [visible, setVisible] = useState(() => new Set<number>([row ?? 0]));
  const count = entries.length.toLocaleString();
  function jump(onlyIfHidden = false) {
    const view = root.current;
    const current = view?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!view || !current || !bar.current) return;
    const mark = current.querySelector("mark");
    const top = bar.current.getBoundingClientRect().bottom;
    const height = view.getBoundingClientRect().bottom - top;
    const rect = (mark ?? current).getBoundingClientRect();
    if (
      onlyIfHidden &&
      (!mark || (rect.top >= top && rect.bottom <= top + height))
    )
      return;
    view.scrollTop += rect.top - top - (mark ? height * 0.35 : 0);
  }
  useLayoutEffect(() => {
    if (row != null && clicked.current !== row) jump();
    clicked.current = null;
  }, [row, entries]);
  useLayoutEffect(() => {
    if (match) jump(true);
  }, [match]);
  useLayoutEffect(() => {
    // All records remain selectable and searchable. Only render syntax
    // spans near the viewport, even on a 1,000-document page.
    const view = root.current!;
    const observer = new IntersectionObserver(
      (changes) => {
        setVisible((previous) => {
          const next = new Set(previous);
          for (const change of changes) {
            const index = Number((change.target as HTMLElement).dataset.row);
            if (change.isIntersecting) next.add(index);
            else next.delete(index);
          }
          return next;
        });
      },
      { root: view, rootMargin: "300px 0px" },
    );
    view
      .querySelectorAll(".json-entry")
      .forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, [entries]);
  return (
    <div className="jsonview" ref={root}>
      <header ref={bar}>
        현재 페이지 {count}건
        {row != null && (
          <>
            <span aria-hidden="true">·</span>
            <button
              className="plain"
              title={
                match?.match
                  ? "현재 일치 위치로 이동"
                  : select
                    ? shortcut(
                        "선택한 행으로 이동 · 이전·다음 행 선택 (⌥↑ · ⌥↓)",
                      )
                    : "선택한 행으로 이동"
              }
              onClick={() => jump()}
            >
              <LocateFixed size={13} />
              {(row + offset + 1).toLocaleString()}행
            </button>
          </>
        )}
        <span className="spacer" />
        {row != null && entries[row] != null && (
          <button
            className="plain"
            title={(row + offset + 1).toLocaleString() + "행 JSON만 복사"}
            onClick={() => copy(singleRecord(entries[row]), notify)}
          >
            <Copy size={14} />
            {(row + offset + 1).toLocaleString()}행 복사
          </button>
        )}
        <button
          className="plain"
          title={"현재 페이지 JSON " + count + "건 복사"}
          onClick={() => copy(text, notify)}
        >
          <Copy size={14} />
          현재 페이지 복사
        </button>
      </header>
      <pre
        className="query-preview"
        data-format="json"
        tabIndex={0}
        style={{
          paddingInlineStart:
            (offset + entries.length).toLocaleString().length + 3 + "ch",
        }}
        aria-keyshortcuts={select ? "Alt+ArrowUp Alt+ArrowDown" : undefined}
        onKeyDown={(e) => {
          if (
            !select ||
            !entries.length ||
            !e.altKey ||
            e.ctrlKey ||
            e.metaKey ||
            e.shiftKey ||
            e.nativeEvent.isComposing ||
            (e.key !== "ArrowUp" && e.key !== "ArrowDown")
          )
            return;
          e.preventDefault();
          const down = e.key === "ArrowDown";
          const next =
            row == null
              ? down
                ? 0
                : entries.length - 1
              : row + (down ? 1 : -1);
          if (next >= 0 && next < entries.length) select(next);
        }}
      >
        {entries.length ? "[\n" : "["}
        {entries.map((record, index) => (
          <span
            key={index}
            data-row={index}
            data-number={(offset + index + 1).toLocaleString()}
            aria-current={row === index ? "true" : undefined}
            className="json-entry"
            onClick={() => {
              if (
                !select ||
                index === row ||
                !window.getSelection()?.isCollapsed
              )
                return;
              clicked.current = index;
              select(index);
            }}
          >
            {visible.has(index) || row === index ? (
              <Highlighted
                text={record}
                hit={match?.row === index ? match.match : undefined}
              />
            ) : (
              record
            )}
            {index < entries.length - 1 ? ",\n" : "\n"}
          </span>
        ))}
        {"]"}
      </pre>
    </div>
  );
}

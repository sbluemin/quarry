import {
  memo,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Copy, LocateFixed } from "lucide-react";
import { copy } from "./Grid";
import { useResultScroll, type ResultPosition } from "./resultLayout";

// The input is already serialized JSON. Tokenize the original text rather
// than decoding it again, so escapes, field order and exact numbers survive.
const Highlighted = memo(function Highlighted({ text }: { text: string }) {
  const result: ReactNode[] = [];
  let start = 0;
  for (const match of text.matchAll(
    /"(?:[^"\\]|\\.)*"|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null/g,
  )) {
    const token = match[0];
    const end = match.index + token.length;
    const kind = token.startsWith('"')
      ? text[end] === ":"
        ? "name"
        : "string"
      : /[a-z]/.test(token[0])
        ? "keyword"
        : "number";
    result.push(
      text.slice(start, match.index),
      <span key={match.index} className={"query-" + kind}>
        {token}
      </span>,
    );
    start = end;
    if (result.length >= 10000) break;
  }
  result.push(text.slice(start));
  return result;
});

export function JsonResult({
  layout,
  text,
  row,
  offset,
  notify,
}: {
  layout?: ResultPosition;
  text: string;
  row?: number;
  offset: number;
  notify: (message: string) => void;
}) {
  const root = useResultScroll<HTMLDivElement>(layout);
  const bar = useRef<HTMLElement>(null);
  // pretty() indents top-level records by exactly two spaces. Newlines
  // inside field values are escaped, nested objects are indented further.
  const entries = useMemo(
    () => (text === "[]" ? [] : text.slice(2, -2).split(/,\n(?=  \{)/)),
    [text],
  );
  const [visible, setVisible] = useState(() => new Set<number>([row ?? 0]));
  const count = entries.length.toLocaleString();
  function jump() {
    const view = root.current;
    const current = view?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!view || !current || !bar.current) return;
    view.scrollTop +=
      current.getBoundingClientRect().top -
      bar.current.getBoundingClientRect().bottom;
  }
  useLayoutEffect(() => {
    if (row != null) jump();
  }, [row, entries]);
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
            <button className="plain" title="선택한 행으로 이동" onClick={jump}>
              <LocateFixed size={13} />
              {(row + offset + 1).toLocaleString()}행
            </button>
          </>
        )}
        <span className="spacer" />
        <button
          className="plain"
          title={"현재 페이지 JSON " + count + "건 복사"}
          onClick={() => copy(text, notify)}
        >
          <Copy size={14} />
          현재 페이지 복사
        </button>
      </header>
      <pre className="query-preview" data-format="json" tabIndex={0}>
        {entries.length ? "[\n" : "["}
        {entries.map((record, index) => (
          <span
            key={index}
            data-row={index}
            aria-current={row === index ? "true" : undefined}
            className="json-entry"
          >
            {visible.has(index) || row === index ? (
              <Highlighted text={record} />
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

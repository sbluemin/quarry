import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  CaseSensitive,
  ChevronDown,
  ChevronUp,
  Copy,
  Search,
  X,
} from "lucide-react";
import { copy, display, pretty } from "./core";
import { formatJson } from "./formatJson";
import { Highlighted } from "./JsonResult";
import { jsonMatches, literalSearch } from "./jsonSearch";
import { shortcut } from "./platform";
import { IconBtn, Modal, ValueSearchInput } from "./ui";

export function formattedValue(value: unknown) {
  if (value && typeof value === "object") return pretty(value);
  if (typeof value === "string" && /^\s*[\[{]/.test(value)) {
    try {
      return formatJson(value);
    } catch {
      // Text columns can also start with a bracket.
    }
  }
}

export function FullValue({
  name,
  value,
  initialSearch,
  close,
  initialHit,
}: {
  name: string;
  value: unknown;
  initialSearch: string;
  close: () => void;
  initialHit?: { start: number; end: number };
}) {
  const raw = useMemo(
    () => (typeof value === "object" ? JSON.stringify(value) : display(value)),
    [value],
  );
  const formatted = useMemo(() => formattedValue(value), [value]);
  // Only a value match can require the compact form (e.g. '"sku":"A"').
  // A filter on the field name alone keeps structured documents expanded.
  const initial = useMemo(() => literalSearch(initialSearch), [initialSearch]);
  const [format, setFormat] = useState(
    () =>
      !initialHit &&
      typeof value === "object" &&
      (!initial || !initial(raw) || !!(formatted && initial(formatted))),
  );
  // Wrapping a single huge line can stall Chromium for seconds on each
  // keystroke. Keep its original lines until the user asks to reflow them.
  const [wrap, setWrap] = useState(() => {
    const body = (format && formatted) || raw;
    for (let i = 0; i + 32768 < body.length;) {
      const end = body.indexOf("\n", i);
      if (end < 0 || end - i > 32768) return false;
      i = end + 1;
    }
    return true;
  });
  const text = format && formatted ? formatted : raw;
  const [term, setTerm] = useState(() =>
    initial && initial(text) ? initialSearch : "",
  );
  const [finding, setFinding] = useState(false);
  const [difference, setDifference] = useState(initialHit);
  const [receipt, setReceipt] = useState<{ text: string }>();
  useEffect(() => {
    if (!receipt) return;
    const timer = window.setTimeout(() => setReceipt(undefined), 1800);
    return () => window.clearTimeout(timer);
  }, [receipt]);
  const [index, setIndex] = useState(0);
  const search = useRef<HTMLInputElement>(null);
  const content = useRef<HTMLPreElement>(null);
  const [sensitive, setSensitive] = useState(false);
  const matches = useMemo(
    () => jsonMatches([text], term, sensitive),
    [text, term, sensitive],
  );
  const count = matches?.count ?? 0;
  const position = Math.min(index, Math.max(count - 1, 0));
  const hit = useMemo(
    () => difference ?? matches?.at(position)?.match,
    [difference, matches, position],
  );
  const move = (step: number) => {
    if (count) setIndex((position + step + count) % count);
  };
  function openSearch() {
    const selection = window.getSelection();
    if (
      selection &&
      !selection.isCollapsed &&
      content.current?.contains(selection.anchorNode) &&
      content.current.contains(selection.focusNode)
    ) {
      const selected = selection.toString();
      // A single-line input would silently strip newlines.
      if (selected && !/[\r\n]/.test(selected)) {
        setTerm(selected);
        setIndex(0);
      }
    }
    setDifference(undefined);
    setFinding(true);
    search.current?.focus();
    search.current?.select();
  }
  function closeSearch() {
    setFinding(false);
    setSensitive(false);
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
    mark?.scrollIntoView({ block: "center", inline: "center" });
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
          {receipt && (
            <span className="ell" role="status" title={receipt.text}>
              {receipt.text}
            </span>
          )}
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
              onClick={() => {
                setDifference(undefined);
                setFormat(!format);
              }}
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
          {format && formatted && formatted !== raw && (
            <button
              className="plain"
              onClick={() =>
                copy(formatted, (text) => setReceipt({ text }), "정렬본 복사됨")
              }
            >
              <Copy size={14} />
              정렬본 복사
            </button>
          )}
          <button
            className="plain"
            onClick={() => copy(raw, (text) => setReceipt({ text }))}
          >
            <Copy size={14} />
            원문 복사
          </button>
        </div>
        {finding && (
          <div className="value-find" role="search" aria-label="필드 내용 검색">
            <ValueSearchInput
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
            <IconBtn
              title="대소문자 구분"
              aria-pressed={sensitive}
              onClick={() => {
                setSensitive(!sensitive);
                setIndex(0);
                search.current?.focus();
              }}
            >
              <CaseSensitive />
            </IconBtn>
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

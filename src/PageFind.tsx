import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, Search, X } from "lucide-react";
import { display, type GridData } from "./core";
import { IconBtn } from "./ui";
import type { Selection } from "./Grid";

export function PageFind({
  data,
  onMatch,
  close,
}: {
  data: GridData;
  onMatch: (hit: Selection | undefined) => void;
  close: () => void;
}) {
  const [text, setText] = useState("");
  const [index, setIndex] = useState(0);
  const [seq, setSeq] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const query = text.toLowerCase();
  const matches = useMemo(() => {
    const hits: number[] = [];
    if (query)
      data.rows.forEach((row, r) =>
        row.forEach((v, c) => {
          if (display(v).toLowerCase().includes(query))
            hits.push(r * data.columns.length + c);
        }),
      );
    return hits;
  }, [data, query]);
  const n = matches.length;
  const current = Math.min(index, n - 1);
  useEffect(() => {
    input.current?.focus();
  }, []);
  useEffect(() => {
    const cell = matches[current],
      cols = data.columns.length;
    onMatch(
      cell != null
        ? { row: Math.floor(cell / cols), col: cell % cols }
        : undefined,
    );
  }, [matches, current, seq]);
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
        placeholder="현재 페이지에서 값 찾기"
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
      <span role="status">
        {!text
          ? data.rows.length.toLocaleString() + "행"
          : n
            ? (current + 1).toLocaleString() + " / " + n.toLocaleString()
            : "일치하는 값 없음"}
      </span>
      <IconBtn
        title="이전 일치 항목 (⇧↵)"
        disabled={!n}
        onClick={() => step(-1)}
      >
        <ArrowUp />
      </IconBtn>
      <IconBtn title="다음 일치 항목 (↵)" disabled={!n} onClick={() => step(1)}>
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

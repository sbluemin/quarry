import { useLayoutEffect, useRef, useState } from "react";
import { Copy } from "lucide-react";
import { columnLabel, copy, display, type GridData } from "./core";
import { tsv } from "./grid-clipboard";
import { Modal } from "./ui";

export function CopyMatchedRows({
  data,
  rows,
  text,
  close,
  notify,
}: {
  data: GridData;
  rows: readonly number[];
  text: string;
  close: () => void;
  notify: (message: string) => void;
}) {
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [headers, setHeaders] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    list.current?.querySelector("input")?.focus();
  }, []);
  const count = rows.length.toLocaleString();
  function submit() {
    if (!chosen.size) return;
    // Keep the grid order regardless of the order of the check marks.
    const cols = [...chosen].sort((a, b) => a - b);
    const subset = {
      documentMode: data.documentMode,
      columns: cols.map((c) => data.columns[c]),
      rows: rows.map((r) => cols.map((c) => data.rows[r][c])),
    };
    void copy(
      tsv(subset, headers),
      notify,
      count + "행 × " + cols.length + "열 복사됨",
    );
    close();
  }
  return (
    <Modal title="일치 행 복사" icon={<Copy size={16} />} close={close}>
      <div className="copy-match-summary">
        <strong className="ell" title={text}>
          {text}
        </strong>
        현재 페이지 {data.rows.length.toLocaleString()}행 중 {count}행
      </div>
      <div className="copy-match-head">
        <span>복사할 열</span>
        <span>첫 일치 행 미리보기</span>
      </div>
      <div
        ref={list}
        className="copy-match-columns"
        role="group"
        aria-label="복사할 열"
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          if (e.key === "Enter") {
            e.preventDefault();
            submit();
            return;
          }
          if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
          e.preventDefault();
          const items = Array.from(e.currentTarget.querySelectorAll("input"));
          const i = items.indexOf(e.target as HTMLInputElement);
          const next =
            e.key === "Home"
              ? 0
              : e.key === "End"
                ? items.length - 1
                : i + (e.key === "ArrowDown" ? 1 : -1);
          items[next]?.focus();
        }}
      >
        {data.columns.map((column, i) => {
          const name = columnLabel(column.name);
          const value = data.rows[rows[0]][i];
          return (
            <label key={i} data-chosen={chosen.has(i) || undefined}>
              <input
                type="checkbox"
                aria-label={name}
                checked={chosen.has(i)}
                onChange={() => {
                  const next = new Set(chosen);
                  if (next.has(i)) next.delete(i);
                  else next.add(i);
                  setChosen(next);
                }}
              />
              <span title={name}>{name}</span>
              <code className="ell">
                {value === undefined ? (
                  <em>필드 없음</em>
                ) : value === null ? (
                  <em>NULL</em>
                ) : value === "" ? (
                  <em>빈 문자열</em>
                ) : (
                  display(value).slice(0, 160)
                )}
              </code>
            </label>
          );
        })}
      </div>
      <footer className="copy-match-actions">
        <label>
          <input
            type="checkbox"
            checked={headers}
            onChange={(e) => setHeaders(e.target.checked)}
          />
          열 이름 포함
        </label>
        <span className="spacer" />
        <button onClick={close}>취소</button>
        <button className="primary" disabled={!chosen.size} onClick={submit}>
          <Copy size={14} />
          {chosen.size ? count + "행 × " + chosen.size + "열 복사" : "복사"}
        </button>
      </footer>
    </Modal>
  );
}

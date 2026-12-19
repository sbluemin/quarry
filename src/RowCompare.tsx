import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { GitCompareArrows, Search, X } from "lucide-react";
import { Brand, IconBtn, Modal } from "./ui";
import {
  compareRows,
  fieldText,
  type ComparedValue,
  type Snapshot,
} from "./rowSnapshot";
import "./row-compare.css";

function Origin({ label, row }: { label: string; row: Snapshot }) {
  const path = [row.database, row.title].filter(Boolean).join(" › ");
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
      <small title={path}>{path}</small>
    </th>
  );
}

function Value({ field }: { field?: ComparedValue }) {
  const text = fieldText(field);
  if (field?.value == null || field.value === "") return <em>{text}</em>;
  return (
    <code className={field.numeric ? "number" : ""} title={field.kind}>
      {text}
    </code>
  );
}

type Scope = "all" | "different" | "single";
const labels = { all: "전체", different: "값 다름", single: "한쪽에만" };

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
  const counts = {
    all: fields.length,
    different: fields.filter((f) => f.state === "different").length,
    single: fields.filter((f) => f.state === "single").length,
  };
  const [scope, setScope] = useState<Scope>(
    counts.different ? "different" : counts.single ? "single" : "all",
  );
  const [term, setTerm] = useState("");
  const query = term.toLowerCase().trim();
  const input = useRef<HTMLInputElement>(null);
  const scroll = useRef<HTMLDivElement>(null);
  // Search both sides, including fields hidden by the initial difference view.
  const [narrow, setNarrow] = useState<Scope>("all");
  const active = query ? narrow : scope;
  const visible = fields.filter(
    ({ name, left, right, state }) =>
      (active === "all" || state === active) &&
      (!query ||
        [name, fieldText(left), fieldText(right)].some((s) =>
          s.toLowerCase().includes(query),
        )),
  );
  useLayoutEffect(() => {
    if (scroll.current) scroll.current.scrollTop = 0;
  }, [active, query]);
  return (
    <Modal
      title="행 비교"
      icon={<GitCompareArrows size={17} />}
      close={close}
      wide
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return;
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
          e.preventDefault();
          input.current?.focus();
          input.current?.select();
        } else if (e.key === "Escape" && term) {
          e.preventDefault();
          setTerm("");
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
              onChange={(e) => {
                setTerm(e.target.value);
                if (!query) setNarrow("all");
              }}
            />
            {term && (
              <IconBtn
                title="검색 지우기"
                onClick={() => {
                  setTerm("");
                  input.current?.focus();
                }}
              >
                <X />
              </IconBtn>
            )}
          </label>
          <span className="spacer" />
          {query ? (
            <span role="status">{visible.length}개 일치</span>
          ) : !counts.different && !counts.single ? (
            <span role="status">모든 필드가 같습니다</span>
          ) : (
            counts.single === counts.all && (
              <span role="status">이름이 같은 필드가 없습니다</span>
            )
          )}
          {counts.different || counts.single ? (
            <div className="segments" role="group" aria-label="표시할 필드">
              {(["all", "different", "single"] as const).map(
                (s) =>
                  counts[s] > 0 && (
                    <button
                      key={s}
                      aria-pressed={s === active}
                      className={s === active ? "sel" : ""}
                      onClick={() => (query ? setNarrow(s) : setScope(s))}
                    >
                      {labels[s]} {counts[s]}
                    </button>
                  ),
              )}
            </div>
          ) : null}
        </div>
        <div className="compare-scroll" tabIndex={0} ref={scroll}>
          <table aria-label="필드별 비교">
            <thead>
              <tr>
                <th scope="col">필드</th>
                <Origin label="기준" row={base} />
                <Origin label="현재" row={current} />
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
              {visible.map(({ name, left, right, state }) => (
                <tr key={name} className={state}>
                  <th scope="row">{name}</th>
                  <td>
                    <Value field={left} />
                  </td>
                  <td>
                    <Value field={right} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <footer>
        <span
          className="compare-time"
          title={new Date(base.savedAt).toLocaleString()}
        >
          비교 기준 지정 · {new Date(base.savedAt).toLocaleTimeString("ko-KR")}
        </span>
        <span className="spacer" />
        <button className="plain" onClick={() => replace()}>
          기준 해제
        </button>
        <button onClick={() => replace(current)}>현재 행을 기준으로</button>
      </footer>
    </Modal>
  );
}

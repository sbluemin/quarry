import { useMemo, useState } from "react";
import { GitCompareArrows } from "lucide-react";
import { Brand, Modal } from "./ui";
import { compareRows, type ComparedValue, type Snapshot } from "./rowSnapshot";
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
        <span>
          {label} · {row.number.toLocaleString()}행
        </span>
      </div>
      <small title={path}>{path}</small>
    </th>
  );
}

function Value({ field }: { field?: ComparedValue }) {
  if (!field) return <em>필드 없음</em>;
  const { value } = field;
  if (value === null) return <em>NULL</em>;
  if (value === "") return <em>빈 문자열</em>;
  const text =
    typeof value === "object" ? JSON.stringify(value) : String(value);
  return (
    <code className={field.numeric ? "number" : ""} title={field.kind}>
      {text}
    </code>
  );
}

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
  const differences = fields.filter((f) => !f.same);
  const [onlyChanges, setOnlyChanges] = useState(differences.length > 0);
  const visible = onlyChanges ? differences : fields;
  return (
    <Modal
      title="행 비교"
      icon={<GitCompareArrows size={17} />}
      close={close}
      wide
    >
      <section className="row-compare">
        <div className="compare-tools">
          <span>
            {differences.length
              ? fields.length + "개 필드 중 " + differences.length + "개 다름"
              : "모든 필드가 같습니다"}
          </span>
          <span className="spacer" />
          <div className="segments" aria-label="표시할 필드">
            <button
              aria-pressed={!onlyChanges}
              className={!onlyChanges ? "sel" : ""}
              onClick={() => setOnlyChanges(false)}
            >
              전체
            </button>
            <button
              aria-pressed={onlyChanges}
              className={onlyChanges ? "sel" : ""}
              disabled={!differences.length}
              onClick={() => setOnlyChanges(true)}
            >
              차이만
            </button>
          </div>
        </div>
        <div className="compare-scroll" tabIndex={0}>
          <table aria-label="필드별 비교">
            <thead>
              <tr>
                <th scope="col">필드</th>
                <Origin label="기준" row={base} />
                <Origin label="현재" row={current} />
              </tr>
            </thead>
            <tbody>
              {visible.map(({ name, left, right, same }) => (
                <tr key={name} className={same ? "same" : "changed"}>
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

import type { Dispatch, SetStateAction } from "react";
import { KeyRound, LockKeyhole, Search, Undo2 } from "lucide-react";
import { display, type Column, type Doc, type Edit } from "./core";
import { IconBtn } from "./ui";

export type Cell = { mode: "default" | "null" | "value"; text: string };

export function initialCell(edit: Edit, index: number): Cell {
  if (edit.mode === "insert") return { mode: "default", text: "" };
  return valueCell(edit.row?.[index]);
}

export function valueCell(value: unknown): Cell {
  if (value == null) return { mode: "null", text: "" };
  return { mode: "value", text: display(value) };
}

function immutable(edit: Edit, column: Column) {
  return column.generated || (edit.mode === "update" && column.primary);
}

function changed(edit: Edit, index: number, cell: Cell) {
  if (immutable(edit, edit.columns[index])) return false;
  const original = initialCell(edit, index);
  return (
    original.mode !== cell.mode ||
    (cell.mode === "value" && cell.text !== original.text)
  );
}

export function sqlData(edit: Edit, cells: Cell[]): Doc {
  return Object.fromEntries(
    cells.flatMap((cell, index) =>
      changed(edit, index, cell)
        ? [[edit.columns[index].name, cell.mode === "null" ? null : cell.text]]
        : [],
    ),
  );
}

export function SqlFields({
  edit,
  cells,
  setCells,
  search,
  setSearch,
  onRevert,
  invalid,
}: {
  edit: Edit;
  cells: Cell[];
  setCells: Dispatch<SetStateAction<Cell[]>>;
  search: string;
  setSearch: (value: string) => void;
  onRevert: (column: string) => void;
  invalid?: string;
}) {
  const filter = search.trim().toLowerCase();
  const patch = (index: number, change: Partial<Cell>) => {
    setCells((prev) =>
      prev.map((cell, i) => (i === index ? { ...cell, ...change } : cell)),
    );
  };
  return (
    <div className="edit-sql">
      <div className="edit-tools">
        <p className="edit-hint">
          {edit.template
            ? "기본 키와 자동 생성 열은 제외했습니다. 고유한 값은 바꿔 주세요."
            : edit.mode === "insert"
              ? "입력하지 않은 열은 기본값을 사용합니다. 빈 문자열은 ‘값’을 선택하세요."
              : "변경한 열만 저장합니다. 기본 키와 자동 생성 열은 잠겨 있습니다."}
        </p>
        {edit.columns.length >= 8 && (
          <div className="column-search">
            <Search size={13} />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="열 이름 검색"
              placeholder="열 이름 검색"
            />
          </div>
        )}
      </div>
      {filter &&
        !edit.columns.some((c) => c.name.toLowerCase().includes(filter)) && (
          <p className="edit-hint">일치하는 열이 없습니다.</p>
        )}
      {edit.columns.map((column, i) => {
        const cell = cells[i];
        const locked = immutable(edit, column);
        const label = column.name;
        if (!label.toLowerCase().includes(filter)) return null;
        const edited = changed(edit, i, cell);
        // Preserve the focused element while characters are inserted or removed.
        const original = initialCell(edit, i).text;
        const multiline =
          /text|json|xml/i.test(column.kind) ||
          original.includes("\n") ||
          original.length > 80;
        const props = {
          "aria-label": label,
          "data-edit-column": i,
          "aria-invalid": invalid === label || undefined,
          value: cell.mode === "value" ? cell.text : "",
          placeholder:
            cell.mode === "null"
              ? "NULL"
              : cell.mode === "default"
                ? "DEFAULT"
                : "빈 문자열",
          onChange: (event: { target: { value: string } }) =>
            patch(i, { mode: "value", text: event.target.value }),
          spellCheck: false,
        };
        return (
          <div
            key={label}
            className={"edit-column" + (edited ? " edited" : "")}
          >
            <div className="edit-name">
              <b title={label}>
                {column.primary && <KeyRound size={13} />}
                <span>{label}</span>
              </b>
              <small title={column.kind}>{column.kind}</small>
            </div>
            {locked ? (
              <div className="edit-locked">
                <LockKeyhole size={13} />
                <code>
                  {edit.mode === "insert"
                    ? "자동 생성"
                    : cell.mode === "null"
                      ? "NULL"
                      : cell.text}
                </code>
              </div>
            ) : (
              <>
                {multiline ? (
                  <textarea {...props} rows={3} />
                ) : (
                  <input {...props} />
                )}
                <select
                  aria-label={label + " 값 설정"}
                  value={cell.mode}
                  onChange={(e) =>
                    patch(i, { mode: e.target.value as Cell["mode"] })
                  }
                >
                  <option value="value">값</option>
                  {edit.mode === "insert" && (
                    <option value="default">기본값</option>
                  )}
                  {column.nullable && <option value="null">NULL</option>}
                </select>
                {edited && (
                  <IconBtn
                    type="button"
                    title={label + " 되돌리기"}
                    onClick={() => {
                      patch(i, initialCell(edit, i));
                      onRevert(label);
                    }}
                  >
                    <Undo2 />
                  </IconBtn>
                )}
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

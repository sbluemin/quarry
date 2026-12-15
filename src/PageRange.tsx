import { useLayoutEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { shortcut } from "./platform";
import { IconBtn } from "./ui";

export function PageRange({
  offset,
  count,
  current,
  total,
  list = false,
  jump,
  resume,
}: {
  offset: number;
  count: number;
  current: number;
  total?: bigint;
  list?: boolean;
  jump?: (position: number) => Promise<string | undefined>;
  resume: () => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [issue, setIssue] = useState("");
  const range = count
    ? (offset + 1).toLocaleString() + " – " + (offset + count).toLocaleString()
    : "0";
  useLayoutEffect(() => {
    if (!open) return;
    if (!jump) return setOpen(false);
    const el = root.current!;
    input.current!.focus();
    input.current!.select();
    function outside(event: Event) {
      if (!el.contains(event.target as Node)) setOpen(false);
    }
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("focusin", outside);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("focusin", outside);
    };
  }, [open, !!jump]);
  // The footer is inert during the request. Wait until React restores
  // interaction before selecting a rejected position for correction.
  useLayoutEffect(() => {
    if (
      open &&
      issue &&
      (document.activeElement === document.body ||
        root.current?.contains(document.activeElement))
    ) {
      input.current?.focus();
      input.current?.select();
    }
  }, [open, issue]);
  if (!jump) return <b>{range}</b>;
  // Redis reports list indexes from zero. All other inputs use the
  // one-based row numbers printed in the grid's left margin.
  const base = list ? 0 : 1;
  const label = list ? "리스트 인덱스로 이동" : "행으로 이동";
  const last =
    total && total > 1n && total <= 1_000_000_000n
      ? Number(total) - 1 + base
      : undefined;
  return (
    <div className="page-range" ref={root}>
      <button
        type="button"
        className="plain"
        title={shortcut(label + " (⌘G)")}
        aria-label={label + " · " + range}
        aria-expanded={open}
        onClick={() => {
          setIssue("");
          setOpen(!open);
        }}
      >
        <b>{range}</b>
      </button>
      {open && (
        <form
          className="row-jump"
          onKeyDown={(event) => {
            if (event.key !== "Escape" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
            resume();
          }}
          onSubmit={async (event) => {
            event.preventDefault();
            setIssue("");
            const submitter = (event.nativeEvent as SubmitEvent)
              .submitter as HTMLButtonElement | null;
            const value = submitter?.value || input.current!.value.trim();
            const n = Number(value.replaceAll(",", ""));
            const error =
              !/^(\d+|\d{1,3}(,\d{3})+)$/.test(value) ||
              n < base ||
              n > 1_000_000_000
                ? list
                  ? "인덱스는 0부터 1,000,000,000까지 입력하세요."
                  : "행 번호는 1부터 1,000,000,000까지 입력하세요."
                : await jump(n - base);
            if (!error) return setOpen(false);
            setIssue(error);
          }}
        >
          <label>
            {list ? "인덱스 (0부터)" : label}
            <input
              ref={input}
              inputMode="numeric"
              aria-label={list ? "리스트 인덱스" : "행 번호"}
              defaultValue={current + base}
              autoComplete="off"
              onChange={() => setIssue("")}
            />
          </label>
          <IconBtn type="submit" title="이동">
            <ArrowRight />
          </IconBtn>
          {(offset > 0 || last) && (
            <div className="jump-edges">
              {offset > 0 && (
                <button className="plain" type="submit" value={base}>
                  {list ? "처음 · 0" : "첫 행"}
                </button>
              )}
              {last && (
                <button
                  className="plain"
                  type="submit"
                  value={last}
                  title={
                    list
                      ? "마지막 인덱스로 이동"
                      : "직전 집계 기준 마지막 행으로 이동"
                  }
                >
                  {list ? "마지막 · " : "마지막 행 · "}
                  {last.toLocaleString()}
                </button>
              )}
            </div>
          )}
          {issue && <span role="alert">{issue}</span>}
        </form>
      )}
    </div>
  );
}

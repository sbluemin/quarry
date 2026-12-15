import { useLayoutEffect, useRef, useState } from "react";
import { ArrowRight } from "lucide-react";
import { shortcut } from "./platform";
import { IconBtn } from "./ui";

export function PageRange({
  offset,
  count,
  current,
  total,
  jump,
  resume,
}: {
  offset: number;
  count: number;
  current: number;
  total?: bigint;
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
  const last =
    total && total > 1n && total <= 1_000_000_000n ? Number(total) : undefined;
  return (
    <div className="page-range" ref={root}>
      <button
        type="button"
        className="plain"
        title={shortcut("행으로 이동 (⌘G)")}
        aria-label={"행으로 이동 · " + range}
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
              n < 1 ||
              n > 1_000_000_000
                ? "1부터 1,000,000,000 사이의 행 번호를 입력하세요."
                : await jump(n - 1);
            if (!error) return setOpen(false);
            setIssue(error);
          }}
        >
          <label>
            행으로 이동
            <input
              ref={input}
              inputMode="numeric"
              aria-label="행 번호"
              defaultValue={current + 1}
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
                <button className="plain" type="submit" value="1">
                  첫 행
                </button>
              )}
              {last && (
                <button
                  className="plain"
                  type="submit"
                  value={last}
                  title="직전 집계 기준 마지막 행으로 이동"
                >
                  마지막 행 · {last.toLocaleString()}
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

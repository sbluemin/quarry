import { useLayoutEffect, useRef, useState } from "react";
import { History, Pencil, ExternalLink } from "lucide-react";
import type { Engine } from "./core";
import { QueryPreview } from "./QueryPreview";
import { IconBtn } from "./ui";

export function RecentFilters<T extends { filter: string }>({
  entries,
  offset,
  choose,
  edit,
  compare,
  engine,
  disabled,
}: {
  entries: T[];
  offset: (item: T) => number;
  choose: (item: T) => void;
  edit: (item: T) => void;
  compare: (item: T) => void;
  engine: Engine;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  function dismiss() {
    setOpen(false);
    root.current
      ?.querySelector<HTMLButtonElement>(".iconbtn")
      ?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    if (!open) return;
    if (disabled) {
      setOpen(false);
      return;
    }
    const el = root.current!;
    el.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus({
      preventScroll: true,
    });
    function outside(e: Event) {
      if (!el.contains(e.target as Node)) setOpen(false);
    }
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("focusin", outside);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("focusin", outside);
    };
  }, [open, disabled]);
  return (
    <div className="filter-history" ref={root}>
      <IconBtn
        type="button"
        title="최근 필터"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setOpen(true);
          }
        }}
      >
        <History size={14} />
      </IconBtn>
      {open && (
        <div
          role="menu"
          aria-label="최근 필터"
          className="recent-filters"
          onKeyDown={(e) => {
            if (e.key === "Escape" || e.key === "Tab") {
              e.stopPropagation();
              e.preventDefault();
              dismiss();
              return;
            }
            const button = e.target as HTMLButtonElement;
            const row = button.closest(".recent-filter-row");
            if (!row) return;
            if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
              e.preventDefault();
              const next =
                e.key === "ArrowRight"
                  ? button.nextElementSibling
                  : button.previousElementSibling;
              if (next instanceof HTMLButtonElement) next.focus();
              return;
            }
            if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key))
              return;
            e.preventDefault();
            const rows = Array.from(
              e.currentTarget.querySelectorAll(".recent-filter-row"),
            );
            const i = rows.indexOf(row);
            const next =
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? rows.length - 1
                  : (i + rows.length + (e.key === "ArrowDown" ? 1 : -1)) %
                    rows.length;
            rows[next]?.querySelector("button")?.focus();
          }}
        >
          <small>최근 필터 · ← → 작업 선택</small>
          {entries.map((entry) => (
            <div className="recent-filter-row" key={entry.filter}>
              <button
                type="button"
                role="menuitem"
                title={entry.filter || "필터 없음"}
                onClick={() => {
                  // Only cancellation returns focus to the trigger. A fast
                  // result can arrive before WebKit blurs that disabled button.
                  setOpen(false);
                  choose(entry);
                }}
              >
                {entry.filter ? (
                  <QueryPreview
                    engine={engine}
                    text={entry.filter}
                    filter
                    inline
                  />
                ) : (
                  <span>필터 없음</span>
                )}
                {offset(entry) > 0 && (
                  <small>{(offset(entry) + 1).toLocaleString()}행부터</small>
                )}
              </button>
              {entry.filter && (
                <button
                  type="button"
                  role="menuitem"
                  title="실행 없이 편집"
                  aria-label={entry.filter + " 편집"}
                  onClick={() => {
                    setOpen(false);
                    edit(entry);
                  }}
                >
                  <Pencil size={14} />
                </button>
              )}
              <button
                type="button"
                role="menuitem"
                title="새 탭에서 첫 페이지 조회"
                aria-label={(entry.filter || "필터 없음") + " 새 탭에서 조회"}
                onClick={() => {
                  setOpen(false);
                  compare(entry);
                }}
              >
                <ExternalLink size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

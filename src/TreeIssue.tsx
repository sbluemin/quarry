import { useId, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CircleAlert, Copy, RefreshCw, Settings2 } from "lucide-react";
import { copy, engines, type Profile } from "./core";
import type { ConnectionIssue } from "./connection-error";
import { TreeLabel } from "./SectionControls";
import { IconBtn } from "./ui";
import "./tree-issue.css";

type Props = {
  profile: Profile;
  database?: string;
  issue: ConnectionIssue;
  notify: (message: string) => void;
  retry: () => void;
  configure: (p: Profile) => void;
};

// Keep the marker in the row. The bubble must escape the scroll container
// and sticky headers without changing the tree's size or scroll position.
export function TreeIssue({
  profile,
  database,
  issue,
  notify,
  retry,
  configure,
}: Props) {
  const [mode, show] = useState<"preview" | "details">();
  const anchor = useRef<HTMLButtonElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const id = useId();
  const expanded = mode === "details";
  const label = (database || profile.name) + " 오류";
  const title =
    issue.title || (database ? "객체 목록 조회 실패" : "DB 목록 조회 실패");
  const summary = issue.hint || issue.message;

  function dismiss() {
    show(undefined);
    anchor.current
      ?.closest(".treeline")
      ?.querySelector<HTMLElement>(".node")
      ?.focus({ preventScroll: true });
  }

  useLayoutEffect(() => {
    if (!mode) return;
    const button = anchor.current!;
    const el = bubble.current!;
    const tree = button.closest(".source-tree");
    const openedAt = tree?.scrollTop;
    if (expanded) el.focus({ preventScroll: true });
    // Show the target only when it was truncated, including names whose
    // environment suffix is kept visible by TreeLabel.
    const names = button
      .closest(".treeline")
      ?.querySelectorAll(".node > .ell, .node > .ell > span");
    const target = el.querySelector<HTMLElement>(".tree-issue-target")!;
    target.hidden = !Array.from(names ?? []).some(
      (node) => node.scrollWidth > node.clientWidth,
    );
    const rect = button.getBoundingClientRect();
    el.style.left =
      Math.min(rect.right + 8, innerWidth - el.offsetWidth - 8) + "px";
    el.style.top =
      Math.max(
        8,
        Math.min(
          rect.top + rect.height / 2 - 19,
          innerHeight - el.offsetHeight - 8,
        ),
      ) + "px";
    const hide = () => show(undefined);
    function closeOnMove(e: Event) {
      if (e.target instanceof Node && el.contains(e.target)) return;
      // Focusing a sticky row can queue a scroll before the dialog opens.
      if (e.target === tree && tree?.scrollTop === openedAt) return;
      if (el.contains(document.activeElement)) dismiss();
      else hide();
    }
    function outside(e: Event) {
      if (!button.contains(e.target as Node) && !el.contains(e.target as Node))
        hide();
    }
    function enterMarker(e: MouseEvent) {
      // A keyboard preview must yield when hovering another error.
      if (!expanded && (e.target as Element).closest(".issue-trigger"))
        outside(e);
    }
    function escape(e: KeyboardEvent) {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "b") hide();
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      if (expanded || document.activeElement === button) dismiss();
      else hide();
    }
    const observer = new ResizeObserver(() => {
      if (!button.offsetWidth) hide();
    });
    observer.observe(button);
    window.addEventListener("keydown", escape, true);
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("mouseover", enterMarker, true);
    window.addEventListener("focusin", outside);
    window.addEventListener("scroll", closeOnMove, true);
    window.addEventListener("resize", closeOnMove);
    window.addEventListener("blur", hide);
    return () => {
      observer.disconnect();
      window.removeEventListener("keydown", escape, true);
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("mouseover", enterMarker, true);
      window.removeEventListener("focusin", outside);
      window.removeEventListener("scroll", closeOnMove, true);
      window.removeEventListener("resize", closeOnMove);
      window.removeEventListener("blur", hide);
    };
  }, [mode, expanded]);

  function preview() {
    if (!document.querySelector('.tree-issue[role="dialog"]')) show("preview");
  }

  return (
    <span
      className="tree-issue-anchor"
      onMouseLeave={() => {
        if (!expanded && !anchor.current?.matches(":focus-visible"))
          show(undefined);
      }}
    >
      <button
        ref={anchor}
        className="plain issue-trigger"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={expanded}
        aria-controls={expanded ? id : undefined}
        aria-describedby={mode === "preview" ? id : undefined}
        onMouseEnter={preview}
        onFocus={(e) => {
          if (e.currentTarget.matches(":focus-visible")) preview();
        }}
        onClick={() => (expanded ? dismiss() : show("details"))}
      >
        <CircleAlert size={15} aria-hidden />
      </button>
      {mode &&
        createPortal(
          <div
            id={id}
            ref={bubble}
            role={expanded ? "dialog" : "tooltip"}
            aria-label={expanded ? label : undefined}
            tabIndex={expanded ? -1 : undefined}
            className="tree-issue"
            onKeyDown={(e) => {
              e.stopPropagation();
              if (!expanded || e.key !== "Tab" || e.metaKey || e.ctrlKey)
                return;
              const actions = e.currentTarget.querySelectorAll("button");
              const first = actions[0],
                last = actions[actions.length - 1];
              if (
                e.target === e.currentTarget ||
                e.target === (e.shiftKey ? first : last)
              ) {
                e.preventDefault();
                (e.shiftKey ? last : first).focus({ preventScroll: true });
              }
            }}
          >
            <span className="tree-issue-target" hidden>
              {expanded ? (
                database || profile.name
              ) : (
                <TreeLabel name={database || profile.name} />
              )}
            </span>
            <header>
              <strong>{title}</strong>
              <small>
                {engines[profile.engine][0]}
                {issue.code && " " + issue.code}
              </small>
            </header>
            {(!expanded || issue.hint) && <p>{summary}</p>}
            {expanded && (
              <>
                <pre>{issue.message}</pre>
                <footer>
                  <IconBtn
                    title="오류 메시지 복사"
                    onClick={() => copy(issue.message, notify)}
                  >
                    <Copy />
                  </IconBtn>
                  <button
                    className="plain"
                    onClick={() => {
                      dismiss();
                      configure(profile);
                    }}
                  >
                    <Settings2 size={14} />
                    연결 설정
                  </button>
                  <button
                    onClick={() => {
                      dismiss();
                      retry();
                    }}
                  >
                    <RefreshCw size={13} />
                    다시 시도
                  </button>
                </footer>
              </>
            )}
          </div>,
          document.body,
        )}
    </span>
  );
}

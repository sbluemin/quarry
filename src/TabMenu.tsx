import { useLayoutEffect, useRef } from "react";
import { Pin, PinOff, RotateCcw, SquareTerminal, X, Copy } from "lucide-react";
import type { Tab } from "./core";
import type { CloseRange } from "./tabActions";
import { shortcut } from "./platform";

export type TabActions = {
  pin: (tab: Tab) => void;
  compare: (tab: Tab) => void;
  move: (tab: Tab, to: number) => void;
  closeMany: (tab: Tab, range: CloseRange) => void;
  reopen: () => void;
  canReopen: boolean;
};
export type MenuAnchor = {
  uid: string;
  x: number;
  y: number;
  trigger: HTMLElement;
};

export function TabMenu({
  tab,
  anchor,
  actions,
  many,
  close,
  openConsole,
  dismiss,
}: {
  tab: Tab;
  anchor: MenuAnchor;
  actions: TabActions;
  many: Record<CloseRange, number>;
  close: () => void;
  openConsole: () => void;
  dismiss: () => void;
}) {
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = menu.current!;
    el.style.left =
      Math.max(5, Math.min(anchor.x, innerWidth - el.offsetWidth - 5)) + "px";
    el.style.top =
      Math.max(5, Math.min(anchor.y, innerHeight - el.offsetHeight - 5)) + "px";
    el.querySelector("button")?.focus({ preventScroll: true });
    const outside = (event: PointerEvent) => {
      if (!el.contains(event.target as Node)) dismiss();
    };
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", dismiss);
    window.addEventListener("blur", dismiss);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", dismiss);
      window.removeEventListener("blur", dismiss);
    };
  }, [anchor, dismiss]);

  function run(fn: () => void) {
    dismiss();
    anchor.trigger.focus({ preventScroll: true });
    fn();
  }
  return (
    <div
      role="menu"
      aria-label={tab.title + " 탭 작업"}
      ref={menu}
      className="tab-menu"
      data-tauri-drag-region="false"
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          run(() => {});
          return;
        }
        if (!["ArrowUp", "ArrowDown", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        const items = Array.from(
          menu.current!.querySelectorAll<HTMLButtonElement>("button:enabled"),
        );
        const index = items.indexOf(
          document.activeElement as HTMLButtonElement,
        );
        const next =
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? items.length - 1
              : (index + (e.key === "ArrowUp" ? -1 : 1) + items.length) %
                items.length;
        items[next].focus();
      }}
    >
      <button role="menuitem" onClick={() => run(() => actions.pin(tab))}>
        {tab.pinned ? <PinOff /> : <Pin />}
        {tab.pinned ? "탭 고정 해제" : "탭 고정"}
      </button>
      <button role="menuitem" onClick={() => run(openConsole)}>
        <SquareTerminal />이 DB에서 새 콘솔
      </button>
      {tab.object && tab.browse && (
        <button role="menuitem" onClick={() => run(() => actions.compare(tab))}>
          <Copy />
          같은 조건으로 새 탭 열기
        </button>
      )}
      <div role="separator" />
      <button role="menuitem" onClick={() => run(close)}>
        <X />탭 닫기<kbd>{shortcut("⌘ W")}</kbd>
      </button>
      {(["other", "right"] as const).map((range) => (
        <button
          role="menuitem"
          key={range}
          disabled={!many[range]}
          title="고정한 탭, 미저장 탭과 실행 중인 탭은 유지됩니다."
          onClick={() => run(() => actions.closeMany(tab, range))}
        >
          {range === "other" ? "다른 탭 닫기" : "오른쪽 탭 닫기"}
          {!!many[range] && <small>{many[range]}</small>}
        </button>
      ))}
      <div role="separator" />
      <button
        role="menuitem"
        disabled={!actions.canReopen}
        onClick={() => run(actions.reopen)}
      >
        <RotateCcw />
        닫은 탭 다시 열기<kbd>{shortcut("⇧ ⌘ T")}</kbd>
      </button>
    </div>
  );
}

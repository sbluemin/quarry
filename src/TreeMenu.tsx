import { useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";

export type MenuAnchor = {
  trigger: HTMLElement;
  x: number;
  y: number;
};

export function TreeMenu({
  menu,
  children,
  close,
  title,
}: {
  menu: MenuAnchor;
  children: React.ReactNode;
  close: () => void;
  title: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  useLayoutEffect(() => {
    closeRef.current = close;
  });
  useLayoutEffect(() => {
    const el = root.current!;
    el.style.left =
      Math.max(6, Math.min(menu.x, innerWidth - el.offsetWidth - 6)) + "px";
    el.style.top =
      Math.max(6, Math.min(menu.y, innerHeight - el.offsetHeight - 6)) + "px";
    el.querySelector<HTMLButtonElement>("button:enabled")?.focus({
      preventScroll: true,
    });
    const hide = () => closeRef.current();
    function outside(e: Event) {
      if (!el.contains(e.target as Node)) hide();
    }
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", hide);
    window.addEventListener("blur", hide);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", hide);
      window.removeEventListener("blur", hide);
    };
  }, [menu]);
  return createPortal(
    <div
      ref={root}
      className="tab-menu source-menu"
      role="menu"
      aria-label={title}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button:enabled")) close();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          close();
          return;
        }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        const choices = Array.from(
          e.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"),
        );
        const i = choices.indexOf(document.activeElement as HTMLButtonElement);
        choices[
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? choices.length - 1
              : (i + choices.length + (e.key === "ArrowDown" ? 1 : -1)) %
                choices.length
        ]?.focus();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

import { useRef } from "react";
import { save } from "./core";

export function SidebarResize({
  width,
  setWidth,
}: {
  width: number;
  setWidth: (value: number) => void;
}) {
  const drag = useRef<{ x: number; width: number; value: number } | null>(null);
  const max = () => Math.min(460, Math.floor(window.innerWidth * 0.4));
  const clamp = (n: number) => Math.min(max(), Math.max(208, Math.round(n)));
  function commit(n: number) {
    setWidth(clamp(n));
    save("sidewidth", clamp(n));
  }
  return (
    <div
      className="side-resize"
      tabIndex={0}
      role="separator"
      aria-label="사이드바 너비"
      aria-valuemin={208}
      aria-valuemax={460}
      aria-valuenow={width}
      aria-orientation="vertical"
      title="드래그 또는 방향키로 너비 조정 · 더블 클릭으로 초기화"
      onDoubleClick={() => commit(272)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 32 : 8;
        const current = clamp(width);
        const n: Record<string, number> = {
          Home: 208,
          End: max(),
          ArrowLeft: current - step,
          ArrowRight: current + step,
        };
        if (Object.hasOwn(n, e.key)) {
          e.preventDefault();
          commit(n[e.key]);
        }
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return;
        // WebKit can start a native text selection in the editor as this
        // divider moves. Preserve the caret and the pending execution range.
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current = { x: e.clientX, width: clamp(width), value: width };
      }}
      onPointerMove={(e) => {
        const start = drag.current;
        if (!start || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        start.value = clamp(start.width + e.clientX - start.x);
        setWidth(start.value);
      }}
      onLostPointerCapture={() => {
        if (drag.current) save("sidewidth", drag.current.value);
        drag.current = null;
      }}
    />
  );
}

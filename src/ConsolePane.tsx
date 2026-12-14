import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { GripHorizontal } from "lucide-react";

const minimumCodeHeight = 96;

export function ConsolePane({
  active,
  expanded,
  hasError,
  toolbar,
  children,
}: {
  active: boolean;
  expanded: boolean;
  hasError: boolean;
  toolbar: ReactNode;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const drag = useRef<{ id: number; y: number; height: number } | null>(null);
  const [height, setHeight] = useState<number>();
  const [available, setAvailable] = useState(810);
  const [panelHeight, setPanelHeight] = useState(0);
  useLayoutEffect(() => {
    const workspace = panel.current?.parentElement;
    if (!active || !workspace) return;
    const editor = panel.current?.querySelector<HTMLElement>(".cm-editor");
    const code = editor?.querySelector<HTMLElement>(".cm-scroller");
    function measure() {
      if (workspace?.clientHeight) setAvailable(workspace.clientHeight);
      // CodeMirror's find/replace panel wraps at narrow widths. Reserve its
      // actual height temporarily, keeping the user's splitter position.
      if (editor?.clientHeight && code)
        setPanelHeight(Math.max(0, editor.clientHeight - code.offsetHeight));
    }
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(workspace);
    if (code) observer.observe(code);
    return () => observer.disconnect();
  }, [active]);

  // Reserve the toolbars, find field, footer and a few usable rows. A manual
  // height belongs to this console and survives a temporary window resize.
  const minimum = minimumCodeHeight + panelHeight;
  const maximum = Math.max(minimum, available - (hasError ? 372 : 300));
  const clamp = (value: number, max: number) =>
    Math.max(minimum, Math.min(value, max));
  const current = clamp(
    height ?? Math.min(320, Math.round(available / 3)),
    maximum,
  );

  return (
    <div className="console-pane" ref={panel} inert={expanded}>
      <div>
        {toolbar}
        <div className="editorbox" style={{ height: current }}>
          {children}
        </div>
        <div
          className="split"
          role="separator"
          aria-label="편집기 높이 조절"
          aria-orientation="horizontal"
          aria-valuemin={minimum}
          aria-valuemax={maximum}
          aria-valuenow={current}
          aria-valuetext={current + "픽셀"}
          tabIndex={0}
          title="드래그 또는 ↑ ↓로 높이 조절 · 두 번 클릭해서 자동 높이로 복원"
          onPointerDown={(e) => {
            if (e.button !== 0 || !e.isPrimary) return;
            // Resizing must not turn selected SQL into a full-script run.
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            drag.current = {
              id: e.pointerId,
              y: e.clientY,
              height: current,
            };
          }}
          onPointerMove={(e) => {
            const start = drag.current;
            if (start?.id === e.pointerId)
              setHeight(clamp(start.height + e.clientY - start.y, maximum));
          }}
          onLostPointerCapture={() => {
            drag.current = null;
          }}
          onKeyDown={(e) => {
            if (e.altKey || e.ctrlKey || e.metaKey) return;
            const step = e.shiftKey ? 6 : 24;
            switch (e.key) {
              case "ArrowUp":
                setHeight(clamp(current - step, maximum));
                break;
              case "ArrowDown":
                setHeight(clamp(current + step, maximum));
                break;
              case "Home":
                setHeight(minimumCodeHeight);
                break;
              case "End":
                setHeight(maximum);
                break;
              case "Enter":
                setHeight(undefined);
                break;
              default:
                return;
            }
            e.preventDefault();
          }}
          onDoubleClick={() => setHeight(undefined)}
        >
          <GripHorizontal size={16} />
        </div>
      </div>
    </div>
  );
}

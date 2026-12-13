import { useLayoutEffect, useRef, type WheelEvent } from "react";

// A repeated execution may replace all results while keeping index zero.
// Re-check both the selection and the list, including after a sidebar resize.
export function useTabStrip(
  items: readonly unknown[],
  selected: string | number,
  selector: string,
) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const root = ref.current;
    const current = root?.querySelector(selector);
    if (!root || !current) return;
    const reveal = () =>
      current.scrollIntoView({ inline: "nearest", block: "nearest" });
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(root);
    observer.observe(current);
    return () => observer.disconnect();
  }, [selected, items, selector]);
  return ref;
}

export function scrollTabs(e: WheelEvent<HTMLDivElement>) {
  if (!e.ctrlKey && !e.shiftKey && Math.abs(e.deltaY) > Math.abs(e.deltaX))
    e.currentTarget.scrollLeft += e.deltaY;
}

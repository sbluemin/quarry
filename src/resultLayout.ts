import { useLayoutEffect, useMemo, useRef } from "react";
import type { Output } from "./core";

export type ResultPosition = { x?: number; y?: number };
export type GridLayout = ResultPosition & {
  widths?: Record<number, number>;
  search?: string;
};

// One small record per result, discarded on a new response. Keeping the
// rendered JSON, inspector and virtualized grids of 32 tabs mounted is costly.
export function useResultLayouts(batch?: Output) {
  return useMemo(() => {
    if (!batch?.extraResults?.length) return [];
    const results = [batch, ...batch.extraResults];
    const occurrences = new Map<string, number>();
    for (const { columns } of results) {
      for (const name of new Set(columns.map((c) => c.name))) {
        occurrences.set(name, (occurrences.get(name) ?? 0) + 1);
      }
    }
    return results.map(({ columns }) => ({
      // Prefer a distinctive field to a row of identical "id" captions.
      hint:
        columns.find((c) => occurrences.get(c.name) === 1)?.name ??
        columns[0]?.name,
      grid: {} as GridLayout,
      json: {} as ResultPosition,
      chart: {} as ResultPosition,
    }));
  }, [batch]);
}

export function useResultScroll<T extends HTMLElement>(
  position?: ResultPosition,
) {
  const ref = useRef<T>(null);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node || !position) return;
    node.scrollTo(position.x ?? 0, position.y ?? 0);
    const save = () => {
      if (node.clientHeight && node.clientWidth) {
        position.x = node.scrollLeft;
        position.y = node.scrollTop;
      }
    };
    node.addEventListener("scroll", save, { passive: true });
    return () => {
      save();
      node.removeEventListener("scroll", save);
    };
  }, [position]);
  return ref;
}

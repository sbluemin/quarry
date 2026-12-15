import { useLayoutEffect, useMemo, useRef } from "react";
import type { Output } from "./core";

export type ResultPosition = { x?: number; y?: number };
export type GridLayout = ResultPosition & {
  widths?: Map<string, number>;
  frozen?: string[];
  search?: string;
};

// widths[0] is the row number. Leave room for scrolling through the rest
// of the result, even with the inspector open or a wide manually sized cell.
export function frozenOffsets(widths: number[], viewport: number) {
  const offsets: number[] = [];
  const limit = viewport - Math.max(120, Math.ceil(viewport / 3));
  let left = widths[0];
  for (let i = 1; i < widths.length - 1; i++) {
    if (left + widths[i] > limit) break;
    offsets.push(left);
    left += widths[i];
  }
  return offsets;
}

// The first track is the row number. Keep the entire header for sorting,
// keyboard focus and column metrics. Window only the much larger body.
export const columnStep = 256;
export function bodyColumns(
  widths: number[],
  viewport: number,
  scroll: number,
  frozen: number,
  active?: number,
) {
  const keep: number[] = [];
  const start = scroll - columnStep;
  const end = scroll + viewport + 2 * columnStep;
  let x = widths[0];
  for (let i = 0; i < widths.length - 1; i++) {
    const right = x + widths[i + 1];
    if (i < frozen || i === active || (right > start && x < end)) keep.push(i);
    x = right;
  }
  return keep;
}

// A frozen column can cover the prefix of a right-aligned amount. Fit the
// text box to the visible fragment so text-overflow can indicate truncation.
// The grid tracks and pointer targets keep their full widths.
export function edgeInsets(
  widths: number[],
  frozen: number,
  scroll: number,
  viewport: number,
) {
  const insets = new Map<string, string>();
  let x = widths[0];
  for (let i = 1; i <= frozen; i++) x += widths[i];
  const start = x + scroll,
    end = viewport + scroll;
  for (let i = frozen + 1; i < widths.length && x < end; i++) {
    const right = x + widths[i];
    const before = Math.max(0, start - x),
      after = Math.max(0, right - end);
    // A deliberately oversized column must still pan across its full text.
    if (
      right > start &&
      widths[i] <= end - start &&
      (before > 10 || after > 10)
    ) {
      const room = widths[i] - before - after;
      const pad = Math.max(0, Math.min(10, Math.floor((room - 10) / 2)));
      insets.set(
        "--edge-" + (i - 1),
        before + pad + "px " + (after + pad) + "px",
      );
    }
    x = right;
  }
  return insets;
}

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

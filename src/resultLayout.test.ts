import { it, expect } from "vitest";
import {
  bodyColumns,
  columnStep,
  frozenOffsets,
  edgeInsets,
} from "./resultLayout";

it("fits numbers between the sticky edge and the scrollbar without touching full cells", () => {
  const widths = [42, 80, 96, 96, 96];
  expect([...edgeInsets(widths, 1, 73, 241)]).toEqual([
    ["--edge-1", "79px 6px"],
  ]);
  expect([...edgeInsets(widths, 1, 0, 241)]).toEqual([
    ["--edge-2", "6px 79px"],
  ]);
  expect(edgeInsets(widths, 1, 96, 314).size).toBe(0);
});

it("windows a wide grid without dropping frozen, focused or partially visible columns", () => {
  const widths = [
    42,
    ...Array.from({ length: 160 }, (_, i) => (i % 5 === 1 ? 280 : 60)),
  ];
  const max = widths.reduce((a, b) => a + b, 0);
  for (const viewport of [450, 948, 1024]) {
    for (let left = 0; left < max - viewport; left += 157) {
      const keep = bodyColumns(
        widths,
        viewport,
        Math.floor(left / columnStep) * columnStep,
        2,
        99,
      );
      const expected = [0, 1, 99];
      let x = widths[0];
      for (let c = 0; c < widths.length - 1; c++) {
        const right = x + widths[c + 1];
        if (x < left + viewport && right > left) expected.push(c);
        x = right;
      }
      expect(keep).toEqual(expect.arrayContaining(expected));
      expect(keep).toEqual([...new Set(keep)].sort((a, b) => a - b));
      expect(keep.length).toBeLessThan(35);
    }
  }
});

it("always leaves the last column and a usable part of a narrow grid scrollable", () => {
  const widths = [42, 62, 91, 120, 210];
  expect(frozenOffsets(widths, 1440)).toEqual([42, 104, 195]);
  expect(frozenOffsets(widths, 350)).toEqual([42, 104]);
  expect(frozenOffsets(widths, 270)).toEqual([42]);
  expect(frozenOffsets(widths, 0)).toEqual([]);
  expect(frozenOffsets([42, 1600, 80], 720)).toEqual([]);
});

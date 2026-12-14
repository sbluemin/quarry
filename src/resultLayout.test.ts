import { it, expect } from "vitest";
import { frozenOffsets } from "./resultLayout";

it("always leaves the last column and a usable part of a narrow grid scrollable", () => {
  const widths = [42, 62, 91, 120, 210];
  expect(frozenOffsets(widths, 1440)).toEqual([42, 104, 195]);
  expect(frozenOffsets(widths, 350)).toEqual([42, 104]);
  expect(frozenOffsets(widths, 270)).toEqual([42]);
  expect(frozenOffsets(widths, 0)).toEqual([]);
  expect(frozenOffsets([42, 1600, 80], 720)).toEqual([]);
});

import { it, expect } from "vitest";
import type { Tab } from "./core";
import { closableTabs, moveTab, togglePin } from "./tabActions";
const tabs: Tab[] = ["a", "b", "c", "d", "e", "f"].map((uid) => ({
  uid,
  title: uid,
  database: "demo",
  id: "db",
  pinned: uid === "a",
}));
const ids = (items: Tab[]) => items.map((t) => t.uid).join("");
it("moves only inside a pin group without losing query identity", () => {
  const pinned = togglePin(tabs, tabs[4]);
  expect(ids(pinned)).toBe("aebcdf");
  expect(moveTab(pinned, pinned[2], 1)).toBe(pinned);
  expect(ids(moveTab(pinned, pinned[1], 0))).toBe("eabcdf");
  expect(ids(moveTab(tabs, tabs[1], 4))).toBe("acdebf");
  expect(ids(togglePin(pinned, pinned[0]))).toBe("eabcdf");
  expect(tabs[4].pinned).toBe(false);
});
it("protects running commands, unsaved and pinned tabs even with a non-active target", () => {
  const dirty = { c: true },
    busy = { e: true };
  expect(ids(closableTabs(tabs, tabs[3], "other", dirty, busy))).toBe("bf");
  expect(ids(closableTabs(tabs, tabs[3], "right", dirty, busy))).toBe("f");
  expect(
    closableTabs(tabs, { ...tabs[3], uid: "removed" }, "other", dirty, busy),
  ).toEqual([]);
});

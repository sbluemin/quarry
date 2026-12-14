import { it, expect } from "vitest";
import type { Tab } from "./core";
import {
  closableTabs,
  comparisonLabel,
  moveTab,
  togglePin,
} from "./tabActions";
const tabs: Tab[] = ["a", "b", "c", "d", "e", "f"].map((uid) => ({
  uid,
  title: uid,
  database: "demo",
  id: "db",
  pinned: uid === "a",
}));
const ids = (items: Tab[]) => items.map((t) => t.uid).join("");
it("distinguishes conditions only on the same table and keeps long values exact", () => {
  const table = {
    ...tabs[1],
    object: { name: "orders", schema: "dbo", kind: "table" },
  };
  const paid = { ...table, uid: "p", browse: { filter: "status = 'paid'" } };
  const refund = {
    ...table,
    uid: "r",
    browse: { filter: "status = 'refunded'" },
  };
  expect(
    comparisonLabel(table, [table, { ...refund, id: "other" }]),
  ).toBeUndefined();
  expect(comparisonLabel(paid, [paid, refund])).toBe("status=paid");
  expect(comparisonLabel(table, [paid, table])).toBe("전체");
  expect(comparisonLabel(refund, [paid, refund])).toBe("status=refunded");
  expect(comparisonLabel(paid, [paid, { ...paid, uid: "s" }])).toBe(
    "1 · status=paid",
  );
  const named = {
    ...table,
    uid: "n",
    browse: { filter: '{"customer.city":"서울"}' },
  };
  expect(comparisonLabel(named, [named, table])).toBe("customer.city=서울");
  const long = ["2", "3"].map((uid) => ({
    ...table,
    uid,
    browse: { filter: "amount > 900719925474099" + uid },
  }));
  expect(comparisonLabel(long[1], long)).toMatch(/4740993$/);
});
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

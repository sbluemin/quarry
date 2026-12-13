import type { Tab } from "./core";

export type CloseRange = "other" | "right";

export function moveTab(tabs: Tab[], tab: Tab, to: number) {
  const from = tabs.findIndex((item) => item.uid === tab.uid);
  if (
    from < 0 ||
    !tabs[to] ||
    from === to ||
    !!tabs[to].pinned !== !!tab.pinned
  )
    return tabs;
  const next = [...tabs];
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export function togglePin(tabs: Tab[], tab: Tab) {
  const rest = tabs.filter((item) => item.uid !== tab.uid);
  if (rest.length === tabs.length) return tabs;
  const boundary = rest.filter((item) => item.pinned).length;
  rest.splice(boundary, 0, { ...tab, pinned: !tab.pinned });
  return rest;
}

// Bulk actions never discard drafts, cancel commands, or close pinned tabs.
export function closableTabs(
  tabs: Tab[],
  target: Tab,
  range: CloseRange,
  dirty: Record<string, boolean>,
  busy: Record<string, boolean>,
) {
  const start = tabs.findIndex((item) => item.uid === target.uid);
  if (start < 0) return [];
  return tabs.filter(
    (item, index) =>
      (range === "other" ? index !== start : index > start) &&
      !item.pinned &&
      !dirty[item.uid] &&
      !busy[item.uid],
  );
}

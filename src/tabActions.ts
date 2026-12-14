import type { Tab } from "./core";

export type CloseRange = "other" | "right";

function equality(text: string) {
  // Only compact plain equality. Keep escapes, unusual identifiers and
  // compound conditions verbatim rather than parsing an SQL expression.
  const simple =
    text.match(
      /^([\w.]+)\s*=\s*(?:N?'([\p{L}\d_.:-]+)'|(-?\d+(?:\.\d+)?))$/u,
    ) ??
    text.match(
      /^\{\s*"([^"\\]+)"\s*:\s*(?:"([^"\\]+)"|(-?\d+(?:\.\d+)?))\s*\}$/,
    );
  if (simple) return { column: simple[1], value: simple[2] ?? simple[3] };
}

export function shortCondition(text: string, valueOnly = false) {
  if (!text) return "전체";
  const eq = equality(text);
  return eq ? (valueOnly ? eq.value : eq.column + "=" + eq.value) : text;
}

// When the source already takes up part of the tab, show the comparison
// value in full if every sibling filters on exactly the same field.
export function sameFilterColumn(t: Tab, peers: Tab[]) {
  const column = equality(t.browse?.filter ?? "")?.column;
  return (
    !!column &&
    peers.every((o) => equality(o.browse?.filter ?? "")?.column === column)
  );
}

// Prefer the distinguishing part of the predicate when several tabs show
// exactly the same table. Keep the full predicate available in the tooltip.
export function comparisonLabel(t: Tab, tabs: Tab[], valueOnly = false) {
  const table = t.object;
  if (!table) return;
  const same = tabs.filter(
    (o) =>
      o.id === t.id &&
      o.database === t.database &&
      o.object?.name === table.name &&
      o.object.schema === table.schema,
  );
  if (same.length < 2) return;
  const labels = same.map((o) =>
    shortCondition(o.browse?.filter ?? "", valueOnly),
  );
  const i = same.findIndex((o) => o.uid === t.uid);
  if (i === -1) return;
  const label = labels[i];
  if (labels.some((other, j) => i !== j && other === label))
    return i + 1 + " · " + label;
  if (label.length <= (valueOnly ? 12 : 16)) return label;
  let shared = 0;
  for (const other of labels) {
    if (other === label) continue;
    let n = 0;
    while (n < label.length && label[n] === other[n]) n++;
    shared = Math.max(n, shared);
  }
  if (shared < 10) return label;
  const start = Math.max(0, shared - 6);
  // Do not split a surrogate pair when shortening a Unicode condition.
  return (
    "…" + label.slice(/[\uDC00-\uDFFF]/.test(label[start]) ? start - 1 : start)
  );
}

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

import type { Output, Snippet, Tab } from "./core";

export function currentSnapshot(
  tabs: Tab[],
  saved: Snippet,
  dirty: Record<string, boolean>,
) {
  return saved.bookmarkId
    ? tabs.find(
        (t) =>
          t.copyOf === saved.bookmarkId &&
          !dirty[t.uid] &&
          t.id === saved.id &&
          t.database === saved.database &&
          t.limit === saved.limit &&
          t.text === saved.query,
      )
    : undefined;
}

// Only the command and its small receipt live in history. Never retain rows
// or documents after their result tab has closed.
export function resultLabel(result: Output) {
  if (result.extraResults?.length)
    return "결과 " + (1 + result.extraResults.length) + "개";
  const rows = result.documents.length || result.rows.length;
  if (!rows && !result.columns.length && result.affected != null)
    return "변경 " + result.affected.toLocaleString() + "행";
  if (!rows && !result.columns.length && result.message) return "완료";
  return rows.toLocaleString() + (result.more ? "+행" : "행");
}

// In sorted order the longest shared prefix is always with a neighbour.
// Identical reruns should get the same preview. Store offsets, not copies of
// long scripts, and keep the command itself unchanged for copy and reopen.
export function queryDifferences(queries: string[]) {
  const distinct = [...new Set(queries)].sort();
  const positions = new Map<string, number>();
  for (let i = 1; i < distinct.length; i++) {
    const a = distinct[i - 1],
      b = distinct[i];
    let pos = 0;
    while (pos < a.length && a[pos] === b[pos]) pos++;
    if (pos < 18) continue;
    positions.set(a, Math.max(positions.get(a) ?? 0, pos));
    positions.set(b, pos);
  }
  return positions;
}

export function aroundDifference(text: string, pos: number) {
  let from = Math.max(0, pos - 10);
  // Prefer a complete nearby field name such as "status" before the value.
  const partial = /[\p{L}\p{N}_]{1,5}$/u.exec(
    text.slice(Math.max(0, from - 5), from),
  );
  if (partial && /[\p{L}\p{N}_]/u.test(text[from])) from -= partial[0].length;
  if (/[\uDC00-\uDFFF]/.test(text[from])) from--;
  const before = text.slice(from, pos).split(/\r?\n/).at(-1)!;
  const value = text.slice(pos, pos + 180).split(/\r?\n/, 1)[0];
  return (from ? "…" : "") + (before + value).trimStart();
}

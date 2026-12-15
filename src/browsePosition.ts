import type { GridData, Output, Request } from "./core";
import type { Selection } from "./Grid";

export type Page = { offset: number; cursor: string };
export type PageTurn =
  | { kind: "jump" | "resize"; row: number }
  | { kind: "step"; forward: boolean; pages: Page[] };

// Offset-based tables can go backwards from a direct jump. A Redis scan
// can advance by a nonuniform (even empty) batch and needs its old cursor.
export function adjacentPage(
  pages: Page[],
  forward: boolean,
  limit: number,
  batch: { count: number; cursor: string; more: boolean },
  useCursor: boolean,
): Page[] | undefined {
  const { offset } = pages.at(-1)!;
  if (forward) {
    if (!batch.more) return;
    const next = { offset: offset + batch.count, cursor: batch.cursor };
    return useCursor ? [...pages, next] : [next];
  }
  if (useCursor) return pages.length > 1 ? pages.slice(0, -1) : undefined;
  if (offset > 0) return [{ offset: Math.max(0, offset - limit), cursor: "" }];
}

// Redis list indices are positions, not IDs. Only carry a selection
// across a page-size change while both snapshots still agree on size,
// digest (if available), and every index/value in the overlapping slice.
// Refresh and conflict recovery still require an explicit new selection.
export function resizeListSelection(
  before: Pick<Output, "rows" | "documents">,
  after: Pick<Output, "rows" | "documents">,
  sel?: Selection,
): Selection | undefined {
  if (!sel) return;
  const a = before.documents[0],
    b = after.documents[0];
  if (!a || !b || a.size !== b.size || a.digest !== b.digest) return;
  const first = before.rows[0]?.[0],
    next = after.rows[0]?.[0];
  if (typeof first !== "number" || typeof next !== "number") return;
  const delta = first - next;
  const mapRow = ({ row, col }: Selection) => {
    const i = row + delta;
    return i >= 0 && i < after.rows.length ? { row: i, col } : undefined;
  };
  const focus = mapRow(sel);
  const anchor = sel.anchor && mapRow(sel.anchor);
  if (!focus || (sel.anchor && !anchor)) return;
  for (
    let i = Math.max(0, -delta);
    i < before.rows.length && i + delta < after.rows.length;
    i++
  ) {
    const [index, value] = before.rows[i];
    const other = after.rows[i + delta];
    if (other[0] !== index || other[1] !== value) return;
  }
  return { ...focus, anchor, reveal: true };
}

// A small Redis list has an atomic whole-list digest. For a large list
// or restricted ACL, keep the adjacent entries and both sides of each
// visible transition. One boundary alone can land on another equal value.
export function listPosition(
  size: number,
  rows: unknown[][],
  at: number,
  digest?: string,
) {
  if (digest) return { size, digest };
  const nearby: [number, string][] = [];
  const value = rows[at]?.[1];
  if (typeof value === "string") {
    for (const direction of [-1, 1]) {
      let pos = at + direction;
      const positions = new Set([pos]);
      if (rows[pos]?.[1] === value) {
        while (rows[pos + direction]?.[1] === value) pos += direction;
        positions.add(pos);
        positions.add(pos + direction);
      }
      for (const position of positions) {
        const [index, entry] = rows[position] ?? [];
        if (
          typeof index === "number" &&
          typeof entry === "string" &&
          entry.length <= 4096 &&
          new TextEncoder().encode(entry).length <= 4096
        )
          nearby.push([index, entry]);
      }
    }
  }
  return { size, nearby };
}

// A position belongs to one page in a single object tab. A sort, page
// change or filter must never silently select a different record.
export function pageIdentity(request: Request) {
  return JSON.stringify([
    request.filter,
    request.sort,
    request.desc,
    request.limit,
    request.offset,
    request.cursor,
  ]);
}

function identity(data: GridData, redisType?: string) {
  if (redisType) {
    // A list index can point at a different value after LPUSH.
    if (redisType === "string") return () => "string";
    if (!["hash", "zset", "set", "stream"].includes(redisType)) return;
    return (row: unknown[]) =>
      typeof row[0] === "string" ? row[0] : undefined;
  }
  const keys = data.columns.flatMap((c, i) => (c.primary ? [i] : []));
  if (!keys.length) return;
  return (row: unknown[]) => {
    const values = keys.map((i) => row[i]);
    if (values.some((v) => v == null)) return;
    return JSON.stringify(values);
  };
}

// Keep just the keys and selected column names, never the previous result.
export function rememberCells(
  data: GridData,
  sel?: Selection,
  redisType?: string,
) {
  if (!sel) return;
  const key = identity(data, redisType);
  if (!key) return;
  const anchor = sel.anchor ?? sel;
  const top = Math.min(sel.row, anchor.row);
  const left = Math.min(sel.col, anchor.col);
  const keys = data.rows.slice(top, Math.max(sel.row, anchor.row) + 1).map(key);
  if (!keys.length || keys.includes(undefined)) return;
  const columns = data.columns
    .slice(left, Math.max(sel.col, anchor.col) + 1)
    .map((c) => c.name);
  const primary = data.columns.filter((c) => c.primary).map((c) => c.name);
  return {
    top,
    left,
    keys,
    range: !!sel.anchor,
    columns,
    primary,
    redisType,
    row: sel.row,
    col: sel.col,
  };
}

export function restoreCells(
  saved: ReturnType<typeof rememberCells>,
  data: GridData,
  redisType?: string,
): Selection | undefined {
  if (!saved || saved.redisType !== redisType) return;
  const key = identity(data, redisType);
  if (!key) return;
  const primary = data.columns.filter((c) => c.primary).map((c) => c.name);
  if (
    primary.length !== saved.primary.length ||
    primary.some((n, i) => n !== saved.primary[i])
  )
    return;
  const left = data.columns.findIndex((c) => c.name === saved.columns[0]);
  if (
    left < 0 ||
    saved.columns.some((n, i) => data.columns[left + i]?.name !== n)
  )
    return;
  const positions = new Map<string, number>();
  data.rows.forEach((r, i) => {
    const id = key(r);
    if (id != null) positions.set(id, positions.has(id) ? -1 : i);
  });
  const top = positions.get(saved.keys[0]!);
  if (
    top == null ||
    top < 0 ||
    saved.keys.some((k, i) => positions.get(k!) !== top + i)
  )
    return;
  const row = top + saved.row - saved.top,
    col = left + saved.col - saved.left;
  const result: Selection = { row, col };
  if (row !== saved.row || col !== saved.col) result.reveal = true;
  if (saved.range) {
    result.anchor = {
      row: row === top ? top + saved.keys.length - 1 : top,
      col: col === left ? left + saved.columns.length - 1 : left,
    };
  }
  return result;
}

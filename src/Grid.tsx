import { shortcut } from "./platform";
import {
  memo,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Search,
  Table2,
  Filter,
  PanelRight,
  ArrowDown,
  ArrowUpRight,
  Check,
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Columns2,
  List,
  Maximize2,
  Braces,
  CalendarDays,
  Copy,
  CopyPlus,
  Hash,
  KeyRound,
  Pin,
  PinOff,
  Pencil,
  Trash2,
  Type,
  X,
} from "lucide-react";
import {
  observeElementOffset,
  observeElementRect,
  useVirtualizer,
} from "@tanstack/react-virtual";
import {
  display,
  copy,
  exactNumber,
  pretty,
  equality,
  records,
  type Engine,
  type ForeignKey,
  type GridData,
  type Column,
} from "./core";
import { IconBtn, Modal } from "./ui";
import { grouped, numeric, summarize } from "./grid-summary";
import { suggestedLabel, type ChartModel } from "./chart";
import { formatJson } from "./formatJson";
import { CellMatch, type TextHit } from "./SearchPreview";
import {
  bounds,
  rangeData,
  referenceLinks,
  composeFilter,
  sqlInList,
  type ChartSettings,
  type FilterMode,
} from "./resultState";

import {
  useResultScroll,
  type GridLayout,
  type ResultPosition,
  frozenOffsets,
  edgeInsets,
  bodyColumns,
  columnStep,
} from "./resultLayout";
import "./grid.css";

// The virtualizer, drag hit testing and CSS tracks share these dimensions.
export const ROW_HEIGHT = 30;
const HEADER_HEIGHT = 33;
export const gridHeight = (rows: number) => HEADER_HEIGHT + rows * ROW_HEIGHT;

type Point = { row: number; col: number };
export type Selection = Point & {
  anchor?: Point;
  reveal?: boolean;
  match?: TextHit;
};
type Props = {
  active?: boolean;
  layout?: GridLayout;
  engine: Engine;
  foreignKeys?: ForeignKey[];
  follow?: (key: ForeignKey, filter: string) => void;
  thousands: readonly string[];
  toggleThousands: (name: string) => void;
  empty?: React.ReactNode;
  filter?: (condition: string) => void;
  condition?: string;
  edit?: () => void;
  duplicate?: () => void;
  removeEntry?: { label: string; run: () => void };
  data: GridData;
  start: number;
  sort: string;
  desc: boolean;
  sortAction?: (name: string) => (() => void) | undefined;
  selection?: Selection;
  searchMatch?: Selection & { seq: number };
  select: (s: Selection) => void;
  inspect: () => void;
  notify: (s: string) => void;
};
// Measure the full page, including rows outside the virtual viewport. Stop
// once a column reaches the preview limit for long text and documents.
function widthsFor(
  { columns, rows, documentMode }: GridData,
  sort: string,
  thousands: readonly string[],
) {
  const ctx = document.createElement("canvas").getContext("2d")!;
  const css = getComputedStyle(document.documentElement);
  const sans = css.getPropertyValue("--sans").trim();
  const mono = css.getPropertyValue("--mono").trim();
  const maxWidth = 340;
  return columns.map((col, i) => {
    ctx.font = "610 12px " + sans;
    const name = ctx.measureText(col.name.replace(/\d/g, "0")).width;
    let width = Math.max(60, name + 41 + (sort === col.name ? 19 : 0));
    const number = numeric(col.kind);
    const format = number && thousands.includes(col.name);
    const badge = /^(status|state)$/i.test(col.name);
    const seen = new Set<string>();
    let currentFont = "";
    for (const row of rows) {
      if (width >= maxWidth) break;
      const value = row[i];
      // The grid uses tabular digits even in proportionally spaced dates.
      const text = cellText(value, format, documentMode)
        .slice(0, 90)
        .replace(/\d/g, "0");
      const pill = badge && Object.hasOwn(tones, text.toLowerCase());
      const font = pill
        ? "550 11px " + sans
        : number || typeof value !== "string"
          ? "12px " + mono
          : // Round the 12.5px Inter size up for canvas. WebKit can measure
            // fractional sizes narrower than the tabular digits in a cell.
            "13px " + sans;
      const key = typeof value + ":" + text;
      if (seen.has(key)) continue;
      seen.add(key);
      if (currentFont !== font) {
        ctx.font = font;
        currentFont = font;
      }
      width = Math.max(width, ctx.measureText(text).width + (pill ? 48 : 25));
    }
    return Math.min(maxWidth, Math.ceil(width));
  });
}

function extend(point: Point, anchor?: Point): Selection {
  if (!anchor || (anchor.row === point.row && anchor.col === point.col))
    return point;
  return { ...point, anchor: { row: anchor.row, col: anchor.col } };
}

// Plain single-cell copies preserve the original text. For rectangular
// selections quote embedded delimiters and guard spreadsheet formula prefixes.
function tsv(data: GridData, includeHeader = false) {
  function field(value: unknown, kind?: string) {
    let text = display(value);
    if (!exactNumber(value, kind) && /^(\s*[=+@-]|[\t\r])/.test(text))
      text = "'" + text;
    return /["\t\r\n]/.test(text)
      ? '"' + text.replaceAll('"', '""') + '"'
      : text;
  }
  const lines = data.rows.map((row) =>
    row
      .map((v, i) =>
        field(v, data.documentMode ? undefined : data.columns[i]?.kind),
      )
      .join("\t"),
  );
  if (includeHeader)
    lines.unshift(data.columns.map((c) => field(c.name)).join("\t"));
  return lines.join("\n");
}

const tones: Record<string, string> = {
  paid: "green",
  delivered: "green",
  active: "green",
  completed: "green",
  success: "green",
  shipped: "blue",
  pending: "amber",
  processing: "amber",
  refunded: "red",
  failed: "red",
  cancelled: "red",
  canceled: "red",
};
function cellText(value: unknown, format: boolean, documentMode?: boolean) {
  const raw = display(value);
  return format && !(documentMode && typeof value === "string")
    ? grouped(raw)
    : raw;
}
function Cell({
  v,
  c,
  match,
  format,
  documentMode,
}: {
  v: unknown;
  c: Column;
  match?: TextHit;
  format: boolean;
  documentMode?: boolean;
}) {
  const raw = cellText(v, format, documentMode);
  const hit = match && <CellMatch text={raw} hit={match} />;
  if (v == null)
    return <span className="null">{hit ?? (v === null ? "NULL" : "—")}</span>;
  if (
    /^(status|state)$/i.test(c.name) &&
    Object.hasOwn(tones, raw.toLowerCase())
  )
    return (
      <span className={"pill " + tones[raw.toLowerCase()]}>
        <i />
        {hit ?? raw}
      </span>
    );
  return (
    <span
      className={
        typeof v === "boolean"
          ? "bool"
          : typeof v === "object"
            ? "json-text"
            : ""
      }
    >
      {hit ?? raw.slice(0, 600)}
    </span>
  );
}
export function SelectionSummary({
  data,
  sel,
  start,
  notify,
}: {
  data: GridData;
  sel: Selection;
  start: number;
  notify: Props["notify"];
}) {
  if (!data.rows[sel.row] || !data.columns[sel.col]) return null;
  if (!sel.anchor)
    return (
      <span className="ell grid-location" title={data.columns[sel.col].name}>
        {start + sel.row + 1}행 · {data.columns[sel.col]?.name}
      </span>
    );
  if (!data.rows[sel.anchor.row] || !data.columns[sel.anchor.col]) return null;
  return <RangeSummary data={data} sel={sel} notify={notify} />;
}

function RangeSummary({
  data,
  sel,
  notify,
}: {
  data: GridData;
  sel: Selection;
  notify: Props["notify"];
}) {
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const { top, bottom, left, right } = bounds(sel);
  const rows = bottom - top + 1;
  const cols = right - left + 1;
  const size = rows * cols;
  // Wait for wide selections to settle while the pointer moves.
  const [settled, setSettled] = useState<Selection>();
  useEffect(() => {
    if (size < 1000) return;
    const timer = window.setTimeout(() => setSettled(sel), 90);
    return () => clearTimeout(timer);
  }, [size, sel]);
  const ready = open || size < 1000 || settled === sel;
  const summary = useMemo(
    () => (ready ? summarize(data, bounds(sel)) : null),
    [ready, data, sel],
  );
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: Event) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
      trigger.current?.focus({ preventScroll: true });
    };
    window.addEventListener("pointerdown", dismiss, true);
    window.addEventListener("focusin", dismiss);
    window.addEventListener("keydown", escape, true);
    return () => {
      window.removeEventListener("pointerdown", dismiss, true);
      window.removeEventListener("focusin", dismiss);
      window.removeEventListener("keydown", escape, true);
    };
  }, [open]);
  useLayoutEffect(() => {
    const host = root.current;
    const popup = host?.querySelector<HTMLElement>(".range-stats");
    const grid = host
      ?.closest(".workspace")
      ?.querySelector<HTMLElement>(".grid");
    if (!open || !host || !popup || !grid) return;
    const place = () => {
      const area = grid.getBoundingClientRect();
      if (!area.width) return;
      const x = host.getBoundingClientRect().left;
      const y = host.getBoundingClientRect().top;
      const min = area.left + 8;
      const max = Math.max(min, area.right - popup.offsetWidth - 8);
      let left = Math.max(min, Math.min(max, x));
      let bottom = y - 8;
      // Avoid hiding the values behind their own totals. Inspect just the
      // rendered, selected cells and prefer moving along the footer.
      const selected = Array.from(
        grid.querySelectorAll<HTMLElement>(
          '[role="gridcell"][aria-selected="true"]',
        ),
        (cell) => cell.getBoundingClientRect(),
      ).filter((r) => r.bottom > bottom - popup.offsetHeight && r.top < bottom);
      const covers = (x: number) =>
        selected.some((r) => r.right > x && r.left < x + popup.offsetWidth);
      if (covers(left)) {
        if (!covers(min)) left = min;
        else if (!covers(max)) left = max;
        else if (
          Math.min(...selected.map((r) => r.top)) - popup.offsetHeight >
          area.top + HEADER_HEIGHT + 8
        )
          bottom = Math.min(...selected.map((r) => r.top)) - 6;
      }
      popup.style.left = left - x + "px";
      popup.style.bottom = "calc(100% + " + (y - bottom) + "px)";
    };
    place();
    const watch = new ResizeObserver(place);
    watch.observe(grid);
    watch.observe(popup);
    return () => watch.disconnect();
  }, [open, sel]);
  const stats = summary?.stats;
  function item(name: string, value: string, rounded = false) {
    return (
      <button
        className="plain"
        aria-label={name + " 복사"}
        title={value}
        onClick={() => {
          void copy(value, notify);
          setOpen(false);
          trigger.current?.focus({ preventScroll: true });
        }}
      >
        {name}
        <strong>
          {rounded && "≈ "}
          {grouped(value)}
        </strong>
        <Copy size={13} />
      </button>
    );
  }
  return (
    <div ref={root} className="range-summary">
      <button
        className="plain range-trigger"
        ref={trigger}
        title="선택 범위 통계"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span>
          {rows}행 × {cols}열 선택
        </span>
        {stats && <strong>합계 {grouped(stats.sum)}</strong>}
        <ChevronUp size={13} />
      </button>
      {open && summary && (
        <div className="range-stats" role="group" aria-label="선택 범위 통계">
          <small>
            {rows}행 × {cols}열 · {size.toLocaleString("ko-KR")}셀
          </small>
          {item("숫자 개수", String(summary.count))}
          {summary.nulls > 0 && item("NULL", String(summary.nulls))}
          {summary.missing > 0 && item("필드 없음", String(summary.missing))}
          {stats && (
            <>
              {item("합계", stats.sum)}
              {item("평균", stats.average, stats.rounded)}
              {item("최솟값", stats.min)}
              {item("최댓값", stats.max)}
            </>
          )}
          <button
            className="plain copy-range"
            onClick={() => {
              void copy(
                tsv(rangeData(data, sel)),
                notify,
                rows + "행 × " + cols + "열 복사됨",
              );
              setOpen(false);
              trigger.current?.focus({ preventScroll: true });
            }}
          >
            <Table2 size={14} />
            선택 범위 복사
          </button>
        </div>
      )}
    </div>
  );
}
// The console can update on every keystroke above an unchanged result
// containing thousands of visible cells. Let scrolling and selection update
// the grid without repeating that work for an editor-only change.
export const Grid = memo(function Grid({
  active: tabActive = true,
  layout,
  empty,
  engine,
  foreignKeys,
  follow,
  thousands,
  toggleThousands,
  filter,
  condition = "",
  edit,
  duplicate,
  removeEntry,
  data,
  selection,
  searchMatch,
  select,
  start,
  sort,
  desc,
  sortAction,
  inspect,
  notify,
}: Props) {
  const { columns, rows } = data;
  const id = useId();
  const current = selection && rows[selection.row]?.[selection.col];
  const range = selection && bounds(selection);
  const predicate =
    selection && filter && !selection.anchor
      ? equality(
          engine,
          columns[selection.col]?.name ?? "",
          current,
          columns[selection.col]?.kind,
        )
      : null;
  function cellFilter(mode: FilterMode) {
    if (!predicate || !filter || !selection) return;
    filter(
      composeFilter(
        engine,
        condition,
        predicate,
        mode,
        equality(engine, columns[selection.col].name, null),
      ),
    );
  }
  function copyCells(headers = false) {
    if (!selection) return;
    const text =
      selection.anchor || headers
        ? tsv(rangeData(data, selection), headers)
        : display(current);
    const receipt =
      selection.anchor && range
        ? range.bottom -
          range.top +
          1 +
          "행 × " +
          (range.right - range.left + 1) +
          "열 복사됨"
        : undefined;
    void copy(text, notify, receipt);
  }

  const [menu, setMenu] = useState<{
    x: number;
    y: number;
    header?: number;
    cell?: DOMRect;
    left: number;
    top: number;
  } | null>(null);
  const links =
    menu && follow && foreignKeys && selection && !selection.anchor
      ? referenceLinks(engine, foreignKeys, data, selection)
      : [];
  const header = menu?.header;
  const formatColumn = columns[header ?? selection?.col ?? -1];
  const formatAction = formatColumn &&
    numeric(formatColumn.kind) &&
    (header != null ||
      !selection?.anchor ||
      selection.anchor.col === selection.col) && (
      <button
        role="menuitemcheckbox"
        aria-checked={thousands.includes(formatColumn.name)}
        onClick={() => toggleThousands(formatColumn.name)}
        title={formatColumn.name + " · 이 열의 표시만 바꿉니다"}
      >
        <Hash size={14} />천 단위 구분
        <span className="spacer" />
        {thousands.includes(formatColumn.name) ? (
          <Check size={14} />
        ) : (
          <small aria-hidden="true">1,234</small>
        )}
      </button>
    );
  const menuRef = useRef<HTMLDivElement>(null);
  const inList = useMemo(
    () =>
      menu && selection?.anchor && selection.anchor.col === selection.col
        ? sqlInList(engine, rangeData(data, selection))
        : undefined,
    [menu, data, selection, engine],
  );
  function showMenu(x: number, y: number, header?: number, cell?: DOMRect) {
    const root = scroller.current;
    if (root)
      setMenu({
        x,
        y,
        header,
        cell,
        left: root.scrollLeft,
        top: root.scrollTop,
      });
  }
  function closeMenu() {
    setMenu(null);
    scroller.current?.focus({ preventScroll: true });
  }
  function copyShortcut(e: React.KeyboardEvent) {
    if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "c") return false;
    e.preventDefault();
    copyCells(e.shiftKey);
    if (menu) closeMenu();
    return true;
  }
  useLayoutEffect(() => {
    const popup = menuRef.current;
    if (!menu || !popup) return;
    function place(start: number, size: number, available: number) {
      const end = available - size - 6;
      return Math.max(6, start <= end ? start : Math.min(start - size, end));
    }
    const { offsetWidth: width, offsetHeight: height } = popup;
    let x = place(menu.x, width, window.innerWidth);
    let y = place(menu.y, height, window.innerHeight);
    // The click may have revealed a clipped value. Keep the actual cell in
    // view while choosing a command, also for Shift+F10 near the bottom.
    const { cell } = menu;
    if (cell) {
      const gap = 4;
      if (cell.bottom + gap + height <= window.innerHeight - 6)
        y = cell.bottom + gap;
      else if (cell.top - gap - height >= 6) y = cell.top - gap - height;
      else if (cell.right + gap + width <= window.innerWidth - 6)
        x = cell.right + gap;
      else if (cell.left - gap - width >= 6) x = cell.left - gap - width;
    }
    popup.style.left = x + "px";
    popup.style.top = y + "px";
  }, [menu]);
  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(null);
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        closeMenu();
      }
    };
    window.addEventListener("pointerdown", close, true);
    window.addEventListener("focusin", close);
    window.addEventListener("keydown", esc, true);
    return () => {
      window.removeEventListener("pointerdown", close, true);
      window.removeEventListener("focusin", close);
      window.removeEventListener("keydown", esc, true);
    };
  }, [menu]);

  const scroller = useResultScroll<HTMLDivElement>(layout);
  const [manual, setManual] = useState<Map<string, number>>(
    () => layout?.widths ?? new Map(),
  );
  const [frozen, setFrozen] = useState<string[]>(() => layout?.frozen ?? []);
  useLayoutEffect(() => {
    if (layout) {
      layout.widths = manual;
      layout.frozen = frozen;
    }
  }, [layout, manual, frozen]);
  const [fontsReady, setFontsReady] = useState(false);
  useLayoutEffect(() => {
    // The first result can arrive while the bundled fonts are still loading.
    if (document.fonts.status === "loading")
      void document.fonts.ready.then(() => setFontsReady(true));
  }, []);
  const defaults = useMemo(
    () => widthsFor(data, sort, thousands),
    [data, sort, fontsReady, thousands],
  );
  const indexWidth = Math.max(42, String(start + rows.length).length * 7 + 14);
  // Keep the viewport flexible, but never distribute spare space to the
  // columns. The sticky header and virtual rows share these exact tracks.
  const widths = useMemo(
    () => [
      indexWidth,
      ...defaults.map((w, i) => manual.get(columns[i].name) ?? w),
    ],
    [indexWidth, defaults, manual, columns],
  );
  const tableWidth = widths.reduce((sum, width) => sum + width, 0);
  // Expanded overlay scrollbars can intercept the centre of the last row.
  // Keep its text clear without spacing every row or reserving a second
  // gutter on systems where the scrollbar already takes up layout space.
  const [overlayWidth, setOverlayWidth] = useState(0);
  const bottomInset = tableWidth > overlayWidth ? 12 : 0;
  const v = useVirtualizer({
    count: rows.length,
    getScrollElement: () => scroller.current,
    estimateSize: () => ROW_HEIGHT,
    initialOffset: layout?.y ?? 0,
    overscan: 12,
    paddingStart: HEADER_HEIGHT,
    scrollPaddingStart: HEADER_HEIGHT,
    paddingEnd: bottomInset,
    scrollPaddingEnd: bottomInset,
    observeElementRect(instance, report) {
      // Preserve the last visible slice while hidden. Clearing it would
      // paint an empty grid until the next ResizeObserver delivery.
      const root = instance.scrollElement!;
      return observeElementRect(instance, (rect) => {
        if (!rect.height || !rect.width) return;
        setOverlayWidth(
          root.clientHeight === root.offsetHeight ? root.clientWidth : Infinity,
        );
        report(rect);
      });
    },
    observeElementOffset(instance, report) {
      const root = instance.scrollElement!;
      let height = root.clientHeight;
      let width = root.clientWidth;
      let hidden = !height || !width;
      // A debounced scroll-end can land while the workspace is display:none.
      // Its zero scrollTop is temporary. Re-read the real offset on return
      // even if the last scroll event itself arrived while the tab was hidden.
      const stop = observeElementOffset(instance, (top, scrolling) => {
        if (root.clientHeight) report(top, scrolling);
      });
      const observer = new ResizeObserver(() => {
        if (!root.clientHeight || !root.clientWidth) {
          hidden = true;
          return;
        }
        keepVisible(root, height, width);
        height = root.clientHeight;
        width = root.clientWidth;
        if (hidden) {
          hidden = false;
          report(root.scrollTop, false);
        }
      });
      observer.observe(root);
      return () => {
        stop?.();
        observer.disconnect();
      };
    },
  });
  const viewport = v.scrollRect?.width ?? 0;
  // A resize can introduce the horizontal track while already at the end.
  // Follow the new bottom only if the user was looking at the last row.
  useLayoutEffect(() => {
    const root = scroller.current;
    if (!bottomInset || !root?.clientHeight || !root.scrollTop) return;
    const end = root.scrollTop + root.clientHeight;
    if (Math.abs(end - gridHeight(rows.length)) < 1)
      root.scrollTop = root.scrollHeight;
  }, [bottomInset]);
  const offsets = frozenOffsets(widths, viewport);
  const samePrefix = frozen.every((name, i) => columns[i]?.name === name);
  const fixed = samePrefix ? Math.min(frozen.length, offsets.length) : 0;
  const fixedWidth = fixed ? offsets[fixed - 1] + widths[fixed] : indexWidth;
  const sticky = offsets.slice(0, fixed).map((left) => ({ left }));
  // Update only the edge columns on horizontal scroll, without triggering
  // a React render or measuring each cell. Ignore hidden workspaces.
  useLayoutEffect(() => {
    const root = scroller.current;
    if (!root || !tabActive || tableWidth <= root.clientWidth) return;
    let last = -1,
      previous = new Map<string, string>();
    const sync = () => {
      if (last === root.scrollLeft || !root.clientWidth) return;
      last = root.scrollLeft;
      const next = edgeInsets(widths, fixed, last, root.clientWidth);
      for (const key of previous.keys())
        if (!next.has(key)) root.style.removeProperty(key);
      for (const [key, value] of next)
        if (previous.get(key) !== value) root.style.setProperty(key, value);
      previous = next;
    };
    sync();
    root.addEventListener("scroll", sync, { passive: true });
    return () => {
      root.removeEventListener("scroll", sync);
      for (const key of previous.keys()) root.style.removeProperty(key);
    };
  }, [widths, fixed, viewport, tabActive, scroller, tableWidth]);
  const wide = columns.length > 32;
  const [left, setLeft] = useState(layout?.x ?? 0);
  function windowAt(root: HTMLDivElement) {
    if (wide && root.clientWidth)
      setLeft(Math.floor(root.scrollLeft / columnStep) * columnStep);
  }
  const visible = wide
    ? bodyColumns(widths, viewport, left, fixed, selection?.col)
    : columns.map((_, i) => i);
  const cells = visible.map((i) => ({
    i,
    c: columns[i],
    style: {
      ...sticky[i],
      gridColumnStart: wide ? i + 2 : undefined,
      paddingInline:
        i >= fixed && numeric(columns[i].kind)
          ? "var(--edge-" + i + ", 10px)"
          : undefined,
    },
  }));
  function freeze(count: number) {
    setFrozen(columns.slice(0, count).map((c) => c.name));
    if (scroller.current) {
      scroller.current.scrollLeft = 0;
      windowAt(scroller.current);
    }
  }
  function revealColumn(col: number) {
    const root = scroller.current;
    // Headers exist even if the row has not been virtualized into view yet.
    const head = root?.querySelectorAll(".g-head [role=columnheader]")[col];
    if (!root || !head || !root.clientWidth) return;
    const rect = head.getBoundingClientRect();
    const left = root.getBoundingClientRect().left;
    if (col >= fixed) {
      if (
        rect.left < left + fixedWidth ||
        rect.width > root.clientWidth - fixedWidth
      )
        root.scrollLeft += rect.left - left - fixedWidth;
      else if (rect.right > left + root.clientWidth)
        root.scrollLeft += rect.right - left - root.clientWidth;
    }
    windowAt(root);
  }
  function reveal({ row, col }: Point) {
    if (row < 0 || row >= rows.length) return;
    revealColumn(col);
    v.scrollToIndex(row, { align: "auto" });
  }
  // A page can arrive after the user has left the tab. Only defer a new
  // destination. Switching tabs by itself must preserve manual scrolling.
  const deferred = useRef<Point | undefined>(undefined);
  useLayoutEffect(() => {
    const point = searchMatch ?? (selection?.reveal ? selection : undefined);
    deferred.current = point;
    if (point && scroller.current?.clientWidth) {
      reveal(point);
      deferred.current = undefined;
    }
  }, [selection, searchMatch?.row, searchMatch?.col, searchMatch?.seq]);
  useLayoutEffect(() => {
    if (tabActive && deferred.current && scroller.current?.clientWidth) {
      reveal(deferred.current);
      deferred.current = undefined;
    }
  }, [tabActive]);
  // Keep a visible selection in view as the editor or inspector grows.
  // Do not jump back to an old selection after the user has scrolled away.
  const keepVisible = useEffectEvent(
    (root: HTMLDivElement, oldHeight: number, oldWidth: number) => {
      if (!selection || !root.clientHeight || !root.clientWidth) return;
      const { row, col } = selection;
      if (root.clientHeight < oldHeight) {
        const top = HEADER_HEIGHT + row * ROW_HEIGHT - root.scrollTop;
        if (top >= HEADER_HEIGHT && top < oldHeight)
          root.scrollTop += Math.max(
            0,
            top + ROW_HEIGHT + bottomInset - root.clientHeight,
          );
      }
      if (root.clientWidth < oldWidth && col >= fixed) {
        const left =
          widths.slice(0, col + 1).reduce((a, b) => a + b, 0) - root.scrollLeft;
        if (left >= fixedWidth && left < oldWidth)
          root.scrollLeft += Math.min(
            left - fixedWidth,
            Math.max(0, left + widths[col + 1] - root.clientWidth),
          );
      }
    },
  );
  function selectPage() {
    if (!rows.length || !columns.length) return;
    scroller.current?.focus({ preventScroll: true });
    select(
      extend(
        { row: 0, col: 0 },
        { row: rows.length - 1, col: columns.length - 1 },
      ),
    );
  }
  function selectColumn(col: number) {
    scroller.current?.focus({ preventScroll: true });
    // This is an explicit column selection, including on a one-row last
    // page. Losing the anchor here changes the default export to all columns.
    select({ row: 0, col, anchor: { row: rows.length - 1, col } });
  }
  function resize(e: React.PointerEvent, i: number) {
    e.stopPropagation();
    e.preventDefault();
    const width = e.currentTarget.parentElement!.getBoundingClientRect().width,
      x = e.clientX;
    const move = (ev: PointerEvent) =>
      setManual((prev) =>
        new Map(prev).set(
          columns[i].name,
          Math.min(1500, Math.max(55, width + ev.clientX - x)),
        ),
      );
    window.addEventListener("pointermove", move);
    window.addEventListener(
      "pointerup",
      () => window.removeEventListener("pointermove", move),
      { once: true },
    );
  }
  const endDrag = useRef<() => void>(() => {});
  useEffect(() => () => endDrag.current(), []);
  function begin(e: React.PointerEvent, point: Point, wholeRow = false) {
    if (e.button !== 0 || e.ctrlKey) return;
    const root = scroller.current!;
    const from =
      e.shiftKey && selection ? (selection.anchor ?? selection) : point;
    const anchor = wholeRow ? { row: from.row, col: columns.length - 1 } : from;
    root.focus({ preventScroll: true });
    select(extend(point, anchor));
    endDrag.current();
    if (e.pointerType === "touch") return;
    let last = point;
    let frame = 0;
    // Use viewport coordinates as virtualized rows can be replaced mid-drag.
    function move(ev: PointerEvent) {
      cancelAnimationFrame(frame);
      const rect = root.getBoundingClientRect();
      const left = rect.left + indexWidth + 1,
        top = rect.top + HEADER_HEIGHT + 1;
      const right = rect.left + Math.min(root.clientWidth, tableWidth) - 1,
        bottom = rect.top + root.clientHeight - 1;
      const x = Math.max(left, Math.min(right, ev.clientX));
      const y = Math.max(top, Math.min(bottom, ev.clientY));
      const el = document
        .elementFromPoint(x, y)
        ?.closest<HTMLElement>("[data-grid-row]");
      if (el && root.contains(el)) {
        const next = {
          row: Number(el.dataset.gridRow),
          col: wholeRow ? 0 : Number(el.dataset.gridCol),
        };
        if (next.row !== last.row || next.col !== last.col) {
          select(extend(next, anchor));
          last = next;
        }
      }
      const speed = (n: number) => Math.min(30, Math.max(-30, n / 3));
      const scrollX = root.scrollLeft,
        scrollY = root.scrollTop;
      if (!wholeRow && x !== ev.clientX)
        root.scrollLeft += speed(ev.clientX - x);
      if (y !== ev.clientY) root.scrollTop += speed(ev.clientY - y);
      if (scrollX !== root.scrollLeft || scrollY !== root.scrollTop)
        frame = requestAnimationFrame(() => move(ev));
    }
    const events = new AbortController();
    endDrag.current = () => {
      events.abort();
      cancelAnimationFrame(frame);
    };
    window.addEventListener("pointermove", move, { signal: events.signal });
    for (const name of ["pointerup", "pointercancel", "blur"]) {
      window.addEventListener(name, endDrag.current, { signal: events.signal });
    }
  }
  function keys(e: React.KeyboardEvent) {
    if (e.target !== e.currentTarget || !rows.length || !columns.length) return;
    const mod = e.metaKey || e.ctrlKey;
    const { row, col } = selection ?? { row: 0, col: 0 };
    if (mod && e.key.toLowerCase() === "a") {
      e.preventDefault();
      selectPage();
      return;
    }
    if (!selection) {
      if (!mod && !e.altKey && e.key.startsWith("Arrow")) {
        e.preventDefault();
        const first = {
          row: Math.min(
            rows.length - 1,
            Math.ceil(e.currentTarget.scrollTop / ROW_HEIGHT),
          ),
          col: 0,
        };
        select(first);
        reveal(first);
      }
      return;
    }
    if (copyShortcut(e)) return;
    if (
      edit &&
      e.key === "F2" &&
      !mod &&
      !e.altKey &&
      !e.shiftKey &&
      !e.nativeEvent.isComposing
    ) {
      e.preventDefault();
      edit();
      return;
    }
    if (e.key === " " && e.shiftKey) {
      e.preventDefault();
      select(extend({ row, col: 0 }, { row, col: columns.length - 1 }));
      return;
    }
    if (e.key === "Escape" && selection.anchor) {
      e.preventDefault();
      select({ row, col });
      reveal({ row, col });
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      inspect();
      return;
    }
    if (e.shiftKey && e.key === "F10") {
      e.preventDefault();
      reveal(selection);
      const cell = scroller.current?.querySelector(".current-cell");
      if (cell) {
        const rect = cell.getBoundingClientRect();
        showMenu(rect.left, rect.bottom, undefined, rect);
      }
      return;
    }
    const page = Math.max(
      1,
      Math.floor((e.currentTarget.clientHeight - HEADER_HEIGHT) / ROW_HEIGHT) -
        1,
    );
    const next = { row, col };
    switch (e.key) {
      case "ArrowDown":
        next.row = mod ? rows.length - 1 : row + 1;
        break;
      case "ArrowUp":
        next.row = mod ? 0 : row - 1;
        break;
      case "ArrowLeft":
        next.col = mod ? 0 : col - 1;
        break;
      case "ArrowRight":
        next.col = mod ? columns.length - 1 : col + 1;
        break;
      case "Home":
        next.col = 0;
        if (mod) next.row = 0;
        break;
      case "End":
        next.col = columns.length - 1;
        if (mod) next.row = rows.length - 1;
        break;
      case "PageDown":
        next.row += page;
        break;
      case "PageUp":
        next.row -= page;
        break;
      default:
        return;
    }
    e.preventDefault();
    next.row = Math.min(rows.length - 1, Math.max(0, next.row));
    next.col = Math.min(columns.length - 1, Math.max(0, next.col));
    select(
      extend(next, e.shiftKey ? (selection.anchor ?? selection) : undefined),
    );
    reveal(next);
  }

  const grid = (
    <div
      role="grid"
      aria-label="결과 표"
      aria-multiselectable="true"
      aria-rowcount={rows.length + 1}
      aria-colcount={columns.length + 1}
      aria-activedescendant={
        selection ? id + "-" + selection.row + "-" + selection.col : undefined
      }
      onFocus={(e) => {
        if (
          e.target === e.currentTarget &&
          !selection &&
          rows.length &&
          columns.length
        )
          select({ row: 0, col: 0 });
      }}
      style={
        {
          scrollPaddingLeft: fixedWidth + 1,
          scrollPaddingTop: HEADER_HEIGHT + 1,
          "--rowh": ROW_HEIGHT + "px",
          "--headh": HEADER_HEIGHT + "px",
        } as React.CSSProperties
      }
      className="grid"
      tabIndex={0}
      ref={scroller}
      onScroll={(e) => {
        windowAt(e.currentTarget);
        // A queued scroll event from revealing the cell may arrive after
        // contextmenu. Only dismiss if the grid actually moved since opening.
        if (
          menu &&
          (menu.left !== e.currentTarget.scrollLeft ||
            menu.top !== e.currentTarget.scrollTop)
        )
          setMenu(null);
      }}
      onKeyDown={keys}
    >
      <div
        className="grid-body"
        style={{
          height: v.getTotalSize(),
          gridTemplateColumns: widths.join("px ") + "px",
          width: tableWidth,
        }}
      >
        <div className="g-row g-head" role="row" aria-rowindex={1}>
          <div className="g-index">
            <button
              aria-label="현재 페이지 전체 선택"
              title={shortcut("현재 페이지 전체 선택 (⌘A)")}
              disabled={!rows.length}
              onClick={selectPage}
            >
              #
            </button>
          </div>
          {columns.map((c, i) => {
            const onSort = sortAction?.(c.name);
            const Icon =
              i === fixed - 1
                ? Pin
                : c.primary
                  ? KeyRound
                  : numeric(c.kind)
                    ? Hash
                    : /date|time/i.test(c.kind)
                      ? CalendarDays
                      : /json|object|array/i.test(c.kind)
                        ? Braces
                        : Type;
            return (
              <div
                key={i}
                role="columnheader"
                style={sticky[i]}
                data-frozen={i < fixed || undefined}
                onContextMenu={(e) => {
                  e.preventDefault();
                  showMenu(e.clientX, e.clientY, i);
                }}
                onKeyDown={(e) => {
                  if (
                    e.key === "ContextMenu" ||
                    (e.shiftKey && e.key === "F10")
                  ) {
                    e.preventDefault();
                    const rect = e.currentTarget.getBoundingClientRect();
                    showMenu(rect.left, rect.bottom, i);
                  }
                }}
                aria-sort={
                  sort === c.name
                    ? desc
                      ? "descending"
                      : "ascending"
                    : undefined
                }
                className={[
                  sort === c.name ? "sorted" : "",
                  range && i >= range.left && i <= range.right
                    ? "in-range"
                    : "",
                ]
                  .filter(Boolean)
                  .join(" ")}
                title={
                  c.name +
                  " · " +
                  c.kind +
                  (c.primary ? " · PK" : "") +
                  (i < fixed ? " · 고정됨" : "") +
                  " · 우클릭으로 열 작업" +
                  (rows.length
                    ? onSort
                      ? " · Shift+클릭으로 열 선택"
                      : " · 열 선택"
                    : "")
                }
              >
                <button
                  style={{ paddingInline: "var(--edge-" + i + ", 8px)" }}
                  disabled={!onSort && !rows.length}
                  onClick={(e) => {
                    if (rows.length && (e.shiftKey || !onSort)) selectColumn(i);
                    else onSort?.();
                  }}
                >
                  <Icon
                    size={13}
                    className={
                      c.primary && i !== fixed - 1 ? "primary-key" : ""
                    }
                  />
                  <span className="ell">{c.name}</span>
                  {sort === c.name &&
                    (desc ? <ArrowDown size={14} /> : <ArrowUp size={14} />)}
                </button>
                <div
                  className="resize-col"
                  aria-hidden="true"
                  title="드래그하여 열 너비 조절 · 더블클릭으로 자동 맞춤"
                  onPointerDown={(e) => resize(e, i)}
                  onDoubleClick={() =>
                    setManual((prev) => {
                      const next = new Map(prev);
                      next.delete(c.name);
                      return next;
                    })
                  }
                />
              </div>
            );
          })}
        </div>
        {v.getVirtualItems().map((vi) => {
          const r = vi.index;
          const active = selection?.row === r;
          const selectedRow = !!range && r >= range.top && r <= range.bottom;
          return (
            <div
              aria-rowindex={r + 2}
              className={"g-row body-row " + (selectedRow ? "picked" : "")}
              role="row"
              key={vi.key.toString()}
              style={{ transform: "translateY(" + vi.start + "px)" }}
            >
              <div
                className="g-index"
                title="행 선택 · Shift로 범위 선택"
                role="rowheader"
                onPointerDown={(e) => begin(e, { row: r, col: 0 }, true)}
                onClick={(e) => {
                  if (!e.detail)
                    select(
                      extend(
                        { row: r, col: 0 },
                        { row: r, col: columns.length - 1 },
                      ),
                    );
                }}
              >
                {start + r + 1}
              </div>
              {cells.map(({ c, i, style }) => {
                const value = rows[r][i];
                const inRange =
                  selectedRow && i >= range!.left && i <= range!.right;
                return (
                  <div
                    key={i}
                    role="gridcell"
                    id={id + "-" + r + "-" + i}
                    aria-selected={inRange}
                    data-grid-row={r}
                    data-grid-col={i}
                    aria-colindex={i + 2}
                    style={style}
                    data-frozen={i < fixed || undefined}
                    onPointerDown={(e) => begin(e, { row: r, col: i })}
                    className={
                      (numeric(c.kind) || typeof value === "number"
                        ? "number "
                        : "") +
                      (active && selection?.col === i ? "current-cell" : "")
                    }
                    onContextMenu={(e) => {
                      e.preventDefault();
                      if (!inRange) select({ row: r, col: i });
                      revealColumn(i);
                      showMenu(
                        e.clientX,
                        e.clientY,
                        undefined,
                        e.currentTarget.getBoundingClientRect(),
                      );
                    }}
                    onClick={(e) => {
                      if (!e.detail) select({ row: r, col: i });
                      // Wait until click so drag selection still uses the
                      // column under the pointer, even along a frozen edge.
                      revealColumn(i);
                    }}
                    onDoubleClick={() => {
                      select({ row: r, col: i });
                      inspect();
                    }}
                    onPointerEnter={(e) => {
                      // Only measure the hovered cell, after layout and any
                      // manual resizing. A tooltip should reveal hidden text.
                      const cell = e.currentTarget;
                      if (!e.buttons && cell.scrollWidth > cell.clientWidth)
                        cell.title = display(value).slice(0, 700);
                      else cell.removeAttribute("title");
                    }}
                    onPointerLeave={(e) =>
                      e.currentTarget.removeAttribute("title")
                    }
                  >
                    <Cell
                      c={c}
                      v={value}
                      format={numeric(c.kind) && thousands.includes(c.name)}
                      documentMode={data.documentMode}
                      match={
                        searchMatch?.row === r && searchMatch.col === i
                          ? searchMatch.match
                          : undefined
                      }
                    />
                  </div>
                );
              })}
            </div>
          );
        })}
      </div>
      {!rows.length && (
        <div className="empty-grid">{empty ?? "표시할 데이터가 없습니다."}</div>
      )}
    </div>
  );
  // WebKit may focus the nearest focusable ancestor on mouse down. As a
  // grid child the menu closed on focusin before the button received click.
  return (
    <>
      {grid}
      {menu && (selection || header != null) && (
        <div
          className="cell-menu"
          role="menu"
          aria-label={header != null ? "열 작업" : "셀 작업"}
          tabIndex={-1}
          ref={menuRef}
          onKeyDown={(e) => {
            if (copyShortcut(e)) return;
            if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key))
              return;
            e.preventDefault();
            const items = Array.from(
              e.currentTarget.querySelectorAll<HTMLButtonElement>(
                "button:enabled",
              ),
            );
            const index = items.indexOf(
              document.activeElement as HTMLButtonElement,
            );
            const i =
              e.key === "Home"
                ? 0
                : e.key === "End"
                  ? items.length - 1
                  : (index + (e.key === "ArrowUp" ? -1 : 1) + items.length) %
                    items.length;
            items[i]?.focus();
          }}
          onClick={closeMenu}
        >
          {header != null ? (
            <>
              <button
                role="menuitem"
                autoFocus
                disabled={!rows.length}
                onClick={() => selectColumn(header)}
              >
                <Columns2 size={14} />이 열 선택
              </button>
              {formatAction}
              {columns.length > 1 &&
                header !== fixed - 1 &&
                header < columns.length - 1 && (
                  <button
                    role="menuitem"
                    disabled={header >= offsets.length}
                    title={
                      header >= offsets.length
                        ? "고정할 열의 너비를 줄이거나 창을 넓혀주세요"
                        : columns[header].name + " 열까지 고정"
                    }
                    onClick={() => freeze(header + 1)}
                  >
                    <Pin size={14} />
                    여기까지 열 고정
                  </button>
                )}
              {frozen.length > 0 && (
                <button role="menuitem" onClick={() => freeze(0)}>
                  <PinOff size={14} />열 고정 해제
                </button>
              )}
            </>
          ) : (
            selection && (
              <>
                <button role="menuitem" autoFocus onClick={() => copyCells()}>
                  <Copy size={14} />
                  {selection.anchor ? "선택 범위 복사" : "값 복사"}
                  <span className="spacer" />
                  <kbd>{shortcut("⌘ C")}</kbd>
                </button>
                <button role="menuitem" onClick={() => copyCells(true)}>
                  <Table2 size={14} />열 이름 포함 복사
                  <span className="spacer" />
                  <kbd>{shortcut("⇧ ⌘ C")}</kbd>
                </button>
                <button
                  role="menuitem"
                  onClick={() =>
                    copy(
                      pretty(
                        selection.anchor
                          ? records(rangeData(data, selection))
                          : records({
                              columns,
                              rows: [rows[selection.row]],
                            })[0],
                      ),
                      notify,
                    )
                  }
                >
                  <Braces size={14} />
                  {selection.anchor
                    ? "선택 범위를 JSON으로 복사"
                    : "행을 JSON으로 복사"}
                </button>
                {inList && (
                  <button
                    role="menuitem"
                    onClick={() => copy(inList.text, notify)}
                    aria-label="IN 목록 복사"
                    title="다른 열 이름 뒤에 붙여넣을 수 있는 SQL 조건을 복사합니다."
                  >
                    <List size={14} />
                    IN 목록 복사
                    <span className="spacer" />
                    <small>{inList.count.toLocaleString()}개</small>
                  </button>
                )}
                {links.map(({ key, text, filter }) => (
                  <button
                    role="menuitem"
                    key={key.name}
                    title={key.schema + "." + text}
                    onClick={() => follow?.(key, filter)}
                  >
                    <ArrowUpRight size={14} />
                    <span className="ell">{text}</span>
                  </button>
                ))}
                {filter && !selection.anchor && (
                  <>
                    {condition && (
                      <>
                        <button
                          role="menuitem"
                          disabled={!predicate}
                          onClick={() => cellFilter("and")}
                        >
                          <Filter size={14} />
                          기존 조건에 추가
                          <span className="spacer" />
                          <kbd>AND</kbd>
                        </button>
                        <button
                          role="menuitem"
                          disabled={!predicate}
                          onClick={() => cellFilter("or")}
                        >
                          <Filter size={14} />
                          또는 이 값 포함
                          <span className="spacer" />
                          <kbd>OR</kbd>
                        </button>
                      </>
                    )}
                    <button
                      role="menuitem"
                      disabled={!predicate}
                      onClick={() => cellFilter("replace")}
                    >
                      <Filter size={14} />
                      {condition ? "이 값으로 교체" : "이 값으로 필터"}
                    </button>
                    <button
                      role="menuitem"
                      disabled={!predicate}
                      onClick={() => cellFilter("exclude")}
                    >
                      <X size={14} />이 값 제외
                    </button>
                  </>
                )}
                {formatAction}
                {!selection.anchor && (
                  <button
                    role="menuitem"
                    onClick={() => selectColumn(selection.col)}
                  >
                    <Columns2 size={14} />이 열 선택
                  </button>
                )}
                <button role="menuitem" onClick={inspect}>
                  <PanelRight size={14} />행 상세 보기
                </button>
                {edit && (
                  <button role="menuitem" onClick={edit}>
                    <Pencil size={14} />
                    선택 항목 편집
                    <kbd aria-hidden="true">F2</kbd>
                  </button>
                )}
                {duplicate && (
                  <button role="menuitem" onClick={duplicate}>
                    <CopyPlus size={14} />이 행으로 새 행 작성
                  </button>
                )}
                {removeEntry && (
                  <button role="menuitem" onClick={removeEntry.run}>
                    <Trash2 size={14} />
                    {removeEntry.label}
                  </button>
                )}
              </>
            )
          )}
        </div>
      )}
    </>
  );
});
function formattedValue(value: unknown) {
  if (value && typeof value === "object") return pretty(value);
  if (typeof value === "string" && /^\s*[\[{]/.test(value)) {
    try {
      return formatJson(value);
    } catch {
      // Text columns can also start with a bracket.
    }
  }
}

// A search hit can be beyond the visible preview. Keep context around the
// match and only build the full formatted document when the user opens it.
function previewFor(value: unknown, filter: string) {
  const raw = display(value);
  const prettyText = raw.length <= 240 ? formattedValue(value) : undefined;
  const text =
    prettyText && (!filter || prettyText.toLowerCase().includes(filter))
      ? prettyText
      : raw;
  const match = filter ? text.toLowerCase().indexOf(filter) : -1;
  let from = text.length <= 240 ? 0 : Math.max(0, match - 80);
  let snippet = text
    .slice(from, from + 240)
    .split("\n", 8)
    .join("\n");
  if (match >= from + snippet.length) {
    from = match;
    snippet = text
      .slice(from, from + 240)
      .split("\n", 8)
      .join("\n");
  }
  const more = from + snippet.length < text.length;
  return {
    expandable: !!prettyText || from > 0 || more,
    content: (
      <>
        {from > 0 && "…"}
        {match < 0 ? (
          snippet
        ) : (
          <>
            {snippet.slice(0, match - from)}
            <mark>
              {snippet.slice(match - from, match - from + filter.length)}
            </mark>
            {snippet.slice(match - from + filter.length)}
          </>
        )}
        {more && "…"}
      </>
    ),
  };
}

export function Inspector({
  layout,
  data,
  sel,
  select,
  close,
  edit,
  remove,
  removeLabel = "행 삭제",
  notify,
  number,
}: {
  layout?: GridLayout;
  data: GridData;
  sel: Selection;
  select: Props["select"];
  close: () => void;
  edit?: () => void;
  remove?: () => void;
  removeLabel?: string;
  notify: Props["notify"];
  number: number;
}) {
  const row = data.rows[sel.row];
  const [term, setTerm] = useState(layout?.search ?? "");
  useLayoutEffect(() => {
    if (layout) layout.search = term;
  }, [layout, term]);
  const [expanded, setExpanded] = useState<number>();
  const input = useRef<HTMLInputElement>(null);
  const filter = term.trim().toLowerCase();
  const highlighted = useRef<HTMLElement>(null);
  const fields = useMemo(
    () =>
      data.columns
        .map((c, i) => ({ c, i, value: row[i] }))
        .filter(
          ({ c, value }) =>
            !filter ||
            c.name.toLowerCase().includes(filter) ||
            display(value).toLowerCase().includes(filter),
        ),
    [row, data.columns, filter],
  );
  useLayoutEffect(() => {
    const field = highlighted.current;
    if (!field) return;
    const area = field.parentElement!;
    const top =
      field.getBoundingClientRect().top - area.getBoundingClientRect().top;
    if (top < 0 || field.offsetHeight > area.clientHeight)
      area.scrollTop += top;
    else if (top + field.offsetHeight > area.clientHeight)
      area.scrollTop += top + field.offsetHeight - area.clientHeight;
  }, [sel.row, sel.col, filter]);
  return (
    <section className="inspector" aria-label="행 상세">
      <div>
        <strong className="ell" title={"행 상세 · " + number}>
          행 상세 · {number}
        </strong>
        <IconBtn
          title="이전 행"
          disabled={sel.row === 0}
          onClick={() =>
            select({ row: sel.row - 1, col: sel.col, reveal: true })
          }
        >
          <ChevronUp />
        </IconBtn>
        <IconBtn
          title="다음 행"
          disabled={sel.row === data.rows.length - 1}
          onClick={() =>
            select({ row: sel.row + 1, col: sel.col, reveal: true })
          }
        >
          <ChevronDown />
        </IconBtn>
        <span className="spacer" />
        {edit && (
          <IconBtn title="행 편집" onClick={edit}>
            <Pencil />
          </IconBtn>
        )}
        {remove && (
          <IconBtn title={removeLabel} onClick={remove}>
            <Trash2 />
          </IconBtn>
        )}
        <IconBtn title="상세 닫기" onClick={close}>
          <X />
        </IconBtn>
      </div>
      <label className="inspect-search">
        <Search size={14} />
        <input
          ref={input}
          type="text"
          aria-label="필드명 또는 값 찾기"
          placeholder="필드명 또는 값 찾기"
          value={term}
          onChange={(e) => setTerm(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && term) {
              e.preventDefault();
              e.stopPropagation();
              setTerm("");
            }
          }}
        />
        <small>
          {filter ? fields.length + " / " : ""}
          {data.columns.length}
        </small>
        {term && (
          <IconBtn
            title="필드 검색 지우기"
            onClick={() => {
              setTerm("");
              input.current?.focus();
            }}
          >
            <X />
          </IconBtn>
        )}
      </label>
      <article>
        {!fields.length && <p>일치하는 필드가 없습니다.</p>}
        {fields.map(({ c, i, value }) => {
          const preview = previewFor(value, filter);
          return (
            <section
              key={i}
              aria-current={i === sel.col}
              ref={i === sel.col ? highlighted : undefined}
            >
              <div>
                <b className="ell" title={c.name}>
                  {c.name}
                </b>
                <small title={c.kind}>{c.kind}</small>
                <span className="spacer" />
                {preview.expandable && (
                  <IconBtn
                    title={c.name + " 전체 보기"}
                    onClick={() => setExpanded(i)}
                  >
                    <Maximize2 />
                  </IconBtn>
                )}
                <IconBtn
                  title={c.name + " 복사"}
                  onClick={() => copy(display(value), notify)}
                >
                  <Copy />
                </IconBtn>
              </div>
              <pre className={value == null || value === "" ? "null" : ""}>
                {value === undefined
                  ? "필드 없음"
                  : value === ""
                    ? "빈 문자열"
                    : preview.content}
              </pre>
            </section>
          );
        })}
      </article>
      {expanded !== undefined && (
        <FullValue
          name={data.columns[expanded].name}
          value={row[expanded]}
          close={() => setExpanded(undefined)}
          notify={notify}
        />
      )}
    </section>
  );
}

function FullValue({
  name,
  value,
  close,
  notify,
}: {
  name: string;
  value: unknown;
  close: () => void;
  notify: Props["notify"];
}) {
  const raw =
    typeof value === "object" ? JSON.stringify(value) : display(value);
  const formatted = useMemo(() => formattedValue(value), [value]);
  const [format, setFormat] = useState(typeof value === "object");
  const [wrap, setWrap] = useState(true);
  return (
    <Modal title="필드 전체 보기" close={close} wide>
      <section className="full-value">
        <div>
          <strong className="ell" title={name}>
            {name}
          </strong>
          <span className="spacer" />
          {formatted && (
            <button
              className="plain"
              aria-pressed={format}
              onClick={() => setFormat(!format)}
            >
              JSON 정렬
            </button>
          )}
          <button
            className="plain"
            aria-pressed={wrap}
            onClick={() => setWrap(!wrap)}
          >
            줄 바꿈
          </button>
          <button className="plain" onClick={() => copy(raw, notify)}>
            <Copy size={14} />
            원문 복사
          </button>
        </div>
        <pre tabIndex={0} style={{ whiteSpace: wrap ? "pre-wrap" : "pre" }}>
          {format && formatted ? formatted : raw}
        </pre>
      </section>
    </Modal>
  );
}
export function Chart({
  layout,
  model,
  settings,
  update,
  openGroup,
}: {
  model: ChartModel;
  layout?: ResultPosition;
  settings: ChartSettings;
  update: (settings: ChartSettings) => void;
  openGroup: (bar: ChartModel["bars"][number]) => void;
}) {
  const { columns, rowCount, bars, zero, count, negative, positive, measure } =
    model;
  const { group, metric, ascending, label } = settings;
  const chart = useResultScroll<HTMLElement>(layout);
  // Leave room for the smallest nonzero bar on either side of a mixed axis.
  const axis =
    negative && positive ? `clamp(3px, ${zero}%, 100% - 3px)` : zero + "%";
  const amounts = bars.map(({ total }) => grouped(total));
  const digits = Math.min(
    36,
    Math.max(12, ...amounts.map((n) => n.length + 1)),
  );
  const status = /^(status|state)$/i.test(columns[group]?.name);
  const counts = metric === -1;
  return (
    <section className="chart" ref={chart}>
      <div>
        <label>
          그룹
          <select
            value={group}
            aria-label="그룹"
            onChange={(e) => {
              const group = +e.target.value;
              update({
                ...settings,
                group,
                label: model.documentMode
                  ? suggestedLabel(columns, group)
                  : undefined,
              });
            }}
          >
            {columns.map((c, i) => (
              <option key={i} value={i}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        {model.documentMode && columns.length > 1 && (
          <label>
            표시명
            <select
              aria-label="표시명"
              value={label ?? -1}
              onChange={(e) =>
                update({
                  ...settings,
                  label: +e.target.value === -1 ? undefined : +e.target.value,
                })
              }
            >
              <option value={-1}>그룹 값</option>
              {columns.map(
                (c, i) =>
                  i !== group &&
                  !["object", "array"].includes(c.kind) && (
                    <option key={i} value={i}>
                      {c.name}
                    </option>
                  ),
              )}
            </select>
          </label>
        )}
        <label>
          집계
          <select
            value={metric}
            aria-label="집계"
            onChange={(e) => update({ ...settings, metric: +e.target.value })}
          >
            <option value={-1}>행 수</option>
            {columns.map(
              (c, i) =>
                numeric(c.kind) && (
                  <option key={i} value={i}>
                    {c.name} 합계
                  </option>
                ),
            )}
          </select>
        </label>
        <button
          className="plain"
          onClick={() => update({ ...settings, ascending: !ascending })}
        >
          {ascending ? <ArrowUp size={14} /> : <ArrowDown size={14} />}
          {ascending ? "낮은 값순" : "높은 값순"}
        </button>
        <span className="spacer" />
        <small>
          현재 페이지 {rowCount.toLocaleString()}행 · {count.toLocaleString()}개
          그룹
          {count > 30 && (ascending ? " 중 하위 30개" : " 중 상위 30개")}
        </small>
      </div>
      <article
        className={"bar-chart" + (counts ? " counts" : "")}
        style={{ "--amount-width": digits + "ch" } as React.CSSProperties}
      >
        <header>
          <strong className="ell" title={columns[group]?.name}>
            {columns[group]?.name}
          </strong>
          <span />
          <strong className="ell" title={measure}>
            {measure}
          </strong>
          {counts && <span>비율</span>}
        </header>
        {bars.length === 0 && <p>집계할 데이터가 없습니다.</p>}
        {bars.map(
          (
            { key, caption: label, suffix, title, total, width, sign },
            index,
          ) => {
            const tone =
              status && Object.hasOwn(tones, label.toLowerCase())
                ? tones[label.toLowerCase()]
                : "";
            return (
              <button
                key={key}
                className="bar-line plain"
                title={
                  title +
                  " · 집계에 포함된 " +
                  bars[index].indices.length +
                  "행 보기"
                }
                aria-label={
                  title +
                  " · " +
                  measure +
                  " " +
                  amounts[index] +
                  " · 원본 " +
                  bars[index].indices.length +
                  "행 보기"
                }
                onClick={() => openGroup(bars[index])}
              >
                <span className="ell" title={title}>
                  {suffix ? (
                    <span className="chart-caption">
                      <span className="ell">{label}</span>
                      <small>{suffix}</small>
                    </span>
                  ) : tone ? (
                    <span className={"pill " + tone}>
                      <i />
                      {label}
                    </span>
                  ) : (
                    label
                  )}
                </span>
                <div className="bar-track">
                  {negative && positive && <i style={{ left: axis }} />}
                  {sign !== 0 && (
                    <div
                      className={"bar " + (sign < 0 ? "red" : tone)}
                      style={{
                        width: `max(2px, ${width}%)`,
                        ...(sign < 0
                          ? { right: `calc(100% - ${axis})` }
                          : { left: axis }),
                      }}
                    />
                  )}
                </div>
                <b title={total}>{amounts[index]}</b>
                {counts && (
                  <small>
                    {((Number(total) / rowCount) * 100).toFixed(1)}%
                  </small>
                )}
              </button>
            );
          },
        )}
      </article>
    </section>
  );
}

import { check, useControlPane } from "./control";
import { DatabaseObjects } from "./Switcher";
import { TreeLabel, databaseLabel } from "./SectionControls";
import { mongoFields } from "./mongoFields";
import type { ChangeDesc, Text } from "@codemirror/state";
import type { TextHit } from "./SearchPreview";
import { moveLocation, type SourceLocation } from "./assist/statement";
import { buildChart, chartColumns, type ChartModel } from "./chart";
import { useTabStrip, scrollTabs } from "./useTabStrip";
import { shortcut, platform } from "./platform";
import {
  Activity,
  useCallback,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type Ref,
} from "react";
import {
  ArrowRight,
  BookMarked,
  Braces,
  ChartNoAxesColumn,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleStop,
  Clock3,
  Copy,
  CopyPlus,
  Database,
  Download,
  ExternalLink,
  Filter,
  Search,
  Maximize2,
  Minimize2,
  ListFilter,
  ListStart,
  ListVideo,
  LocateFixed,
  TextSelect,
  LockKeyhole,
  PenLine,
  CircleCheck,
  ListTree,
  PanelRight,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  SquareTerminal,
  Table2,
  Timer,
  Trash2,
  WandSparkles,
  X,
} from "lucide-react";
import {
  api,
  uid,
  asGrid,
  display,
  pretty,
  records,
  redis,
  sql,
  type Edit,
  type GridData,
  type ForeignKey,
  type Output,
  type Profile,
  type ConsoleDraft,
  type Request,
  type Snippet,
  type Tab,
  type BrowseSettings,
  type Target,
  copy,
} from "./core";
import { Brand, Confirm, IconBtn, Modal, Spinner } from "./ui";
import { resultLabel } from "./queryHistory";
import { diagnostic } from "./query-error";
import { QueryPreview } from "./QueryPreview";
import { RecentFilters } from "./RecentFilters";
import { QueryError } from "./QueryError";
import {
  canExportCommand,
  defaultChart,
  remapChart,
  type ChartSettings,
} from "./resultState";
import { useResultLayouts, type GridLayout } from "./resultLayout";
import {
  adjacentPage,
  type Page,
  type PageTurn,
  listPosition,
  pageIdentity,
  rememberCells,
  resizeListSelection,
  restoreCells,
} from "./browsePosition";
import { JsonResult } from "./JsonResult";
import { jsonEntries } from "./jsonSearch";
import { ExportDialog } from "./ExportDialog";
import { ChartRows } from "./ChartRows";
import "./results.css";
import { PageFind, RunClock } from "./PageFind";
import { PageRange } from "./PageRange";
import { PageTotal, type RowTotal } from "./PageTotal";
import { createAssistCatalog, rememberFields } from "./assist/catalog";
import { Editor, type EditorHandle } from "./Editor";
import {
  Chart,
  Grid,
  ROW_HEIGHT,
  SelectionSummary,
  type Selection,
} from "./Grid";
import { Inspector } from "./Inspector";
import { RowCompare } from "./RowCompare";
import { captureRow, type Snapshot } from "./rowSnapshot";
import { SaveQuery } from "./SaveQuery";
import { ConsolePane } from "./ConsolePane";

type Props = {
  t: Tab;
  baseRow?: Snapshot;
  setBaseRow: (row?: Snapshot) => void;
  p: Profile;
  active: boolean;
  theme: string;
  autoAssist: boolean;
  objects?: Output["objects"];
  pageSize: number;
  revision: number;
  insertedHere: boolean;
  reselectHere: boolean;
  draft: (value?: ConsoleDraft) => void;
  queryHit?: TextHit;
  focusOnLoad: boolean;
  browseObject: (target: Target) => void;
  edit: (v: Edit) => void;
  notify: (s: string) => void;
  openConsole: (t: Target, query?: string, limit?: number) => void;
  copyConsole: (text: string, limit: number, selection?: string) => void;
  copyCommand?: Ref<() => void>;
  openRelated: (t: Target, browse: BrowseSettings) => void;
  rememberBrowse: (browse: BrowseSettings) => void;
  busy: (value: boolean) => void;
  configure: () => void;
  record: (s: Snippet) => void;
  saved: Snippet[];
  bookmark: (s: Snippet) => boolean;
  refreshTree: () => void;
};
type QuerySnapshot = {
  query: string;
  source: string;
  limit: number;
  from?: number;
  statementLines?: string;
  confirmed?: boolean;
};
// A previous result can stay on screen alongside a later error. Track their
// locations independently, including edits made while the request was running.
function useRunLocation(
  run: QuerySnapshot | undefined,
  text: string,
  trackFullQuery = false,
) {
  const [point, setPoint] = useState<SourceLocation>();
  function original() {
    if (run && (run.statementLines || trackFullQuery))
      return { from: run.from ?? 0, lines: run.statementLines ?? "" };
  }
  // Re-anchor only for a new response. Subsequent edits use CodeMirror's map.
  useLayoutEffect(() => {
    setPoint(run?.source === text ? original() : undefined);
  }, [run]);
  function move(value: string, changes: ChangeDesc, doc: Text) {
    if (!run || (!run.statementLines && !trackFullQuery)) return;
    setPoint((prev) =>
      run.source === value
        ? original()
        : prev && moveLocation(prev, run.query, changes, doc),
    );
  }
  return [point, move] as const;
}
type View = "grid" | "json" | "chart" | "structure";
type PagePosition = {
  identity: string;
  cells: ReturnType<typeof rememberCells>;
  inspect: boolean;
  focused: boolean;
  layout: GridLayout;
};
type Browsed = {
  filter: string;
  pages: Page[];
  identity: string;
  order: string;
};
type Recent = Browsed & { position?: PagePosition };

function missingPosition(position: number, list: boolean) {
  if (list)
    return "현재 리스트에 인덱스 " + position.toLocaleString() + "이 없습니다.";
  return (
    "현재 결과에 " + (position + 1).toLocaleString() + "번째 행이 없습니다."
  );
}

// A fast lookup can finish before Chrome blurs the editor in the old tab.
// Leave focus alone if the user has already moved to another visible control.
function canFocusLookup() {
  const current = document.activeElement;
  return (
    !current ||
    current === document.body ||
    !!current.closest(".workspace[hidden]")
  );
}

// Keep the scroll position, resized columns and chart choices for just this
// result. Never mount the JSON or chart views until the user asks for them.
function ResultView({
  visible,
  children,
}: {
  visible: boolean;
  children: () => ReactNode;
}) {
  const [seen, setSeen] = useState(visible);
  useEffect(() => {
    if (visible) setSeen(true);
  }, [visible]);
  if (!visible && !seen) return null;
  return (
    <Activity mode={visible ? "visible" : "hidden"}>{children()}</Activity>
  );
}
const empty: GridData = { columns: [], rows: [] };
const noFormats: string[] = [];
const pageSizes = [25, 50, 100, 250, 500, 1000];
function structure(out: Output): GridData {
  if (out.rows.length) return out;
  const keys = out.foreignKeys ?? [];
  return {
    columns: [
      "열 이름",
      "데이터 형식",
      "기본 키",
      "NULL 허용",
      "자동 생성",
      ...(keys.length ? ["참조 대상"] : []),
    ].map((name) => ({ name, kind: "" })),
    rows: out.columns.map((c) => [
      c.name,
      c.kind,
      c.primary ? "PK" : "",
      c.nullable ? "예" : "아니요",
      c.generated ? "예" : "아니요",
      ...(keys.length
        ? [
            keys
              .flatMap((key) =>
                key.columns
                  .filter((part) => part.source === c.name)
                  .map((part) =>
                    [key.schema, key.table, part.target].join("."),
                  ),
              )
              .join(", "),
          ]
        : []),
    ]),
  };
}
export function Workspace(props: Props) {
  const { t, p, edit, notify, active } = props;
  const object = t.object,
    isRedis = redis(p.engine),
    isMongo = p.engine === "mongodb",
    isSql = sql(p.engine);
  const [text, setText] = useState(t.text ?? "");
  const priorIssue = t.priorIssue && text === t.text ? t.priorIssue : undefined;
  const catalog = useMemo(
    () => createAssistCatalog(p, t.database, props.objects),
    [p, t.database, props.objects],
  );
  const savedText = useRef(t.text ?? "");
  const savedLimit = useRef(props.pageSize);
  function reportDraft(query: string, cap: number) {
    // For a bookmark the row cap is part of what Save persists. A one-off
    // limit change in an ordinary scratch console needs no discard prompt.
    const changed =
      query !== savedText.current ||
      ((t.bookmarkId || t.copyOf) && cap !== savedLimit.current);
    props.draft(changed ? { text: query, limit: cap } : undefined);
  }
  function markSaved() {
    savedText.current = text;
    savedLimit.current = limit;
    props.draft();
  }
  const editor = useRef<EditorHandle>(null);
  const [expanded, setExpanded] = useState(false);
  const [view, setView] = useState<View>("grid");
  const describe = view === "structure";
  const [limit, setLimit] = useState(props.pageSize);
  const [filter, setFilter] = useState(t.browse?.filter ?? "");
  const [draft, setDraft] = useState(t.browse?.filter ?? "");
  function follow(key: ForeignKey, condition: string) {
    const hasSchema = p.engine === "sqlserver" || p.engine === "postgresql";
    props.openRelated(
      {
        id: p.id,
        database: hasSchema ? t.database : key.schema,
        object: {
          name: key.table,
          kind: "table",
          schema: hasSchema ? key.schema : "",
        },
      },
      { filter: condition },
    );
  }
  const [resumeFocus, setResumeFocus] = useState<
    "filter" | "grid" | "emptySelection" | "find" | "json"
  >();
  const focusAfterLookup = useRef(
    props.focusOnLoad || (!!t.independent && !!t.browse),
  );
  // A new Redis key has its own tab. Empty SQL/MongoDB results have no
  // grid to give focus back to when the insert dialog closes.
  const firstInsert = useRef(props.insertedHere);
  const [sort, setSort] = useState(t.browse?.sort ?? "");
  const [desc, setDesc] = useState(t.browse?.desc ?? false);
  const [pages, setPages] = useState([{ offset: 0, cursor: "" }]);
  const [total, setTotal] = useState<RowTotal>();
  const { offset, cursor } = pages.at(-1)!;
  const [rev, setRev] = useState(0);
  const [batch, setOut] = useState<Output>();
  const [resultIndex, setResultIndex] = useState(0);
  const out = resultIndex ? batch?.extraResults?.[resultIndex - 1] : batch;
  const layouts = useResultLayouts(batch);
  const [tableLayout, setTableLayout] = useState<GridLayout>({});
  const layout =
    object && !describe
      ? { grid: tableLayout, json: undefined, chart: undefined }
      : layouts[resultIndex];
  const resultStrip = useTabStrip(
    layouts,
    resultIndex,
    '[aria-selected="true"]',
  );
  const resultViews = useRef(
    new Map<number, { view: View; selection?: Selection; inspect: boolean }>(),
  );
  const [charts, setCharts] = useState<
    Record<number, { columns: GridData["columns"]; settings: ChartSettings }>
  >({});
  const lastPage = useRef<Browsed | null>(null);
  const resumePage = useRef<PagePosition | null>(null);
  const [recent, setRecent] = useState<Recent[]>([]);
  const order = JSON.stringify([sort, desc, limit]);
  const revisit = useRef<PagePosition | undefined>(undefined);
  const restoring = useRef(false);
  const [error, setError] = useState("");
  const [failedRun, setFailedRun] = useState<QuerySnapshot>();
  const [failedPosition, moveFailure] = useRunLocation(failedRun, text, true);
  const [fixRequested, setFixRequested] = useState(false);
  const [job, setJob] = useState("");
  const [canceling, setCanceling] = useState("");
  const running = useRef("");
  const [confirm, setConfirm] = useState<QuerySnapshot>();
  const [saving, setSaving] = useState<"save" | "copy">();
  const [sel, setSel] = useState<Selection>();
  const [formats, setFormats] = useState<Record<number, string[]>>({});
  const thousands = formats[resultIndex] ?? noFormats;
  const [inspect, setInspect] = useState(false);
  const openInspector = useCallback((keyboard = false) => {
    const search =
      keyboard &&
      box.current?.querySelector<HTMLInputElement>(".inspect-search input");
    if (search) {
      search.focus();
      search.select();
    } else setInspect(true);
  }, []);
  function closeInspector() {
    setInspect(false);
    setResumeFocus("grid");
  }
  const toggleThousands = useCallback(
    (name: string) => {
      setFormats((prev) => {
        const list = prev[resultIndex] ?? noFormats;
        return {
          ...prev,
          [resultIndex]: list.includes(name)
            ? list.filter((s) => s !== name)
            : [...list, name],
        };
      });
    },
    [resultIndex],
  );
  const [exporting, setExporting] = useState(false);
  function openExport(event: React.MouseEvent<HTMLButtonElement>) {
    event.currentTarget.focus({ preventScroll: true });
    setExporting(true);
  }
  const [group, setGroup] = useState<ChartModel["bars"][number]>();
  const [find, setFind] = useState(false);
  const [searchMatch, setMatch] = useState<
    Selection & { seq: number; matchedCells?: readonly number[] }
  >();
  const [lastRun, setLastRun] = useState<
    QuerySnapshot & { completedAt: number }
  >();
  const [liveSource, moveResult] = useRunLocation(lastRun, text);
  const [revealSource, setRevealSource] = useState(false);
  useLayoutEffect(() => {
    if (!revealSource || expanded) return;
    setRevealSource(false);
    if (liveSource && lastRun)
      editor.current?.focusRange({
        anchor: liveSource.from,
        head: liveSource.from + lastRun.query.length,
      });
  }, [expanded, revealSource, liveSource, lastRun]);
  function jumpToSource() {
    setRevealSource(true);
    setExpanded(false);
  }
  const [preview, setPreview] = useState(false);
  function showPreview(e: React.MouseEvent<HTMLButtonElement>) {
    e.currentTarget.focus({ preventScroll: true });
    setPreview(true);
  }
  const [choosingObject, setChoosingObject] = useState(false);
  const database = databaseLabel(p, t.database) || "기본 DB";
  const [statementLines, setStatementLines] = useState<string>();
  const [hasSelection, setHasSelection] = useState(false);
  const [outputId, setOutputId] = useState(0);
  const [reselectOn, setReselectOn] = useState<number>();
  const prevRev = useRef(props.revision);
  const box = useRef<HTMLElement>(null);
  // Keep a logical destination rather than a DOM node. A new response can
  // replace the whole grid, and retaining a detached grid retains its rows.
  const focusPart = useRef<string>(undefined);
  const previousExpansion = useRef(expanded);
  function focusGrid() {
    box.current
      ?.querySelector<HTMLElement>(".grid")
      ?.focus({ preventScroll: true });
  }
  useLayoutEffect(() => {
    // Wait for menu dismissal or for the restored page to stop being inert.
    if (!resumeFocus) return;
    setResumeFocus(undefined);
    if (!active) return;
    if (resumeFocus === "filter") editor.current?.focusEnd();
    else if (resumeFocus === "find" || resumeFocus === "json")
      box.current
        ?.querySelector<HTMLElement>(
          resumeFocus === "find" ? ".page-find input" : ".jsonview pre",
        )
        ?.focus({ preventScroll: true });
    else {
      focusGrid();
      // Grid focus normally selects the first cell. A removed record has no
      // successor we can safely select on behalf of the user.
      if (resumeFocus === "emptySelection") setSel(undefined);
    }
  }, [resumeFocus, active]);
  const data = useMemo(
    () => (out ? (describe ? structure(out) : asGrid(out, isMongo)) : empty),
    [out, describe, isMongo],
  );
  const collection = useMemo(() => {
    if (!isMongo || describe) return;
    if (object) return object.name;
    if (!lastRun) return;
    // Aggregation outputs can reshape documents and don't describe a collection.
    try {
      const command = JSON.parse(lastRun.query);
      if (
        Object.keys(command)[0] === "find" &&
        typeof command.find === "string"
      )
        return command.find as string;
    } catch {
      return;
    }
  }, [isMongo, describe, object, lastRun]);
  const assistedColumns = useMemo(
    () =>
      collection && out
        ? mongoFields(data.columns, out.documents)
        : data.columns,
    [collection, data.columns, out],
  );
  useEffect(() => {
    if (collection) rememberFields(p, t.database, collection, assistedColumns);
  }, [assistedColumns, collection, p, t.database]);
  const json = useMemo(() => {
    // Avoid re-serializing a large result on each query editor keystroke.
    let contents: { text: string; entries: string[] } | undefined;
    return () => {
      if (!contents) {
        const text = pretty(
          isMongo && !describe ? (out?.documents ?? []) : records(data),
        );
        contents = { text, entries: jsonEntries(text) };
      }
      return contents;
    };
  }, [isMongo, describe, out, data]);
  const ready = !!out && !job && !error;
  const metadata = isRedis && object ? out?.documents[0] : undefined;
  const kind = metadata ? String(metadata.type) : object?.kind;
  const list = isRedis && kind === "list";
  const zset = isRedis && kind === "zset";
  const useCursor = isRedis && !list && !zset;
  const redisSize =
    metadata &&
    !useCursor &&
    typeof metadata.size === "number" &&
    Number.isSafeInteger(metadata.size)
      ? BigInt(metadata.size)
      : undefined;
  const fields = useMemo(() => chartColumns(data, out?.documents), [data, out]);
  const chart = useMemo(() => {
    const previous = charts[resultIndex];
    return (
      (previous && remapChart(previous.settings, previous.columns, fields)) ??
      defaultChart(fields, isRedis && kind === "zset")
    );
  }, [charts, resultIndex, fields, isRedis, kind]);
  const chartModel = useMemo(() => {
    let result: ChartModel | undefined;
    return () => (result ??= buildChart(data, fields, chart));
  }, [data, fields, chart]);
  const priorPage =
    object &&
    !describe &&
    out &&
    lastPage.current &&
    lastPage.current.filter !== filter
      ? lastPage.current
      : null;
  const pageOffset = priorPage?.pages.at(-1)?.offset ?? offset;
  const canWrite = !p.readOnly && !!object && kind !== "view" && !describe;
  const hasKey = isRedis || data.columns.some((c) => c.primary);
  const row = sel && data.rows[sel.row];
  const multiRow = !!sel?.anchor && sel.anchor.row !== sel.row;
  const [comparing, setComparing] = useState<Snapshot>();
  const compare =
    ready && !multiRow && row && sel && !describe
      ? {
          label: props.baseRow ? "기준 행과 비교" : "비교 기준으로 지정",
          run() {
            const current = captureRow(
              {
                tab: t.uid,
                engine: p.engine,
                connection: p.name,
                database: isRedis ? "DB " + t.database : t.database,
                title: object
                  ? [object.schema, object.name].filter(Boolean).join(".")
                  : t.title + " · 결과 " + (resultIndex + 1),
                number: pageOffset + sel.row + 1,
                run:
                  !object && lastRun
                    ? { number: outputId, completedAt: lastRun.completedAt }
                    : undefined,
                column: data.columns[sel.col].name,
              },
              data,
              sel.row,
            );
            focusGrid();
            if (props.baseRow) setComparing(current);
            else props.setBaseRow(current);
          },
        }
      : undefined;
  const canEdit =
    view === "grid" &&
    !multiRow &&
    canWrite &&
    ready &&
    hasKey &&
    !!row &&
    (!isRedis || ["string", "hash", "list", "zset"].includes(kind!));
  const canRemove =
    !multiRow &&
    canWrite &&
    ready &&
    hasKey &&
    (isRedis || (view === "grid" && !!row));
  const canInsert = canWrite && ready && (!isRedis || kind !== "string");
  const entryKind = isRedis && ["hash", "set", "zset"].includes(kind!);
  const canRemoveEntry =
    entryKind &&
    canRemove &&
    view === "grid" &&
    row?.every((v) => typeof v === "string" || typeof v === "number");
  const canDuplicate =
    isSql &&
    canInsert &&
    !multiRow &&
    !!row &&
    data.columns.some((c) => !c.primary && !c.generated);
  function change(mode: Edit["mode"], selected = true) {
    if (!object) return;
    // Native dialogs restore the element focused at showModal(), even when
    // the toolbar or a transient context menu initiated the edit.
    if (view === "grid") focusGrid();
    edit({
      mode,
      target: {
        id: p.id,
        database: t.database,
        object: { ...object, kind: kind! },
      },
      columns: data.columns,
      column: selected ? sel?.col : undefined,
      row: selected && mode !== "insert" ? row : undefined,
      template: selected && mode === "insert" ? row : undefined,
      lastEntry: mode === "removeEntry" && metadata?.size === 1,
      listPosition:
        isRedis && kind === "list" && mode === "update" && selected && sel
          ? listPosition(
              Number(metadata?.size),
              data.rows,
              sel.row,
              metadata?.digest as string | undefined,
            )
          : undefined,
      keySnapshot:
        isRedis && mode === "delete"
          ? {
              type: kind!,
              size: Number(metadata?.size),
              rows: data.rows,
              digest: metadata?.digest as string | undefined,
            }
          : undefined,
      doc: sel && isMongo && selected ? out?.documents[sel.row] : undefined,
      ttl: metadata?.ttl as number | undefined,
      expiresAt: metadata?.expiresAt as number | undefined,
    });
  }
  const stale =
    !!priorPage ||
    !!(
      lastRun &&
      out &&
      (lastRun.source !== text || lastRun.limit !== limit || error)
    );
  function findInPage() {
    const field =
      box.current?.querySelector<HTMLInputElement>(".page-find input");
    if (!field) return setFind(true);
    // Select only the old query, before a fast typist can enter a new one.
    field.focus();
    field.select();
  }
  function closeFind() {
    setFind(false);
    setLookup("");
    setMatch(undefined);
    if (view === "json")
      box.current
        ?.querySelector<HTMLElement>(".jsonview pre")
        ?.focus({ preventScroll: true });
    else setResumeFocus(sel ? "grid" : "emptySelection");
  }
  function rememberPage() {
    if (describe || !lastPage.current || !out) return;
    // Removing the filter bar for the schema changes the grid height. Read
    // the scroll position before the browser clamps it to the new viewport.
    const root = box.current?.querySelector<HTMLElement>(".grid");
    resumePage.current = {
      identity: lastPage.current.identity,
      cells: rememberCells(data, sel, isRedis ? kind : undefined),
      inspect,
      focused: root === document.activeElement,
      layout: root?.clientHeight
        ? { ...tableLayout, x: root.scrollLeft, y: root.scrollTop }
        : { ...tableLayout },
    };
  }
  function changeView(next: View) {
    if (view === next) return;
    if (describe !== (next === "structure")) {
      rememberPage();
      // Structure rows and data rows have different column models.
      if (priorPage) {
        // Leave the failed expression in the editor as a draft. Returning
        // from the schema should reload only the last successful page.
        setFilter(priorPage.filter);
        setPages(priorPage.pages);
      }
      setSel(undefined);
      setOut(undefined);
      lastPage.current = null;
      setInspect(false);
    }
    setMatch(undefined);
    setFind(false);
    setLookup("");
    if (next === "chart") rememberChart(chart);
    setView(next);
  }
  function rememberChart(settings: ChartSettings) {
    setCharts((all) => ({
      ...all,
      [resultIndex]: { columns: fields, settings },
    }));
  }
  function selectResult(index: number) {
    if (index === resultIndex || !batch || job) return;
    resultViews.current.set(resultIndex, { view, selection: sel, inspect });
    const previous = resultViews.current.get(index);
    setResultIndex(index);
    setSel(previous?.selection);
    setView(previous?.view ?? "grid");
    setInspect(previous?.inspect ?? false);
    setFind(false);
    setLookup("");
    setMatch(undefined);
  }
  function restoreFilter() {
    if (priorPage && !job) {
      // The displayed page already matches the last successful request.
      restoring.current = true;
      setFilter(priorPage.filter);
      setDraft(priorPage.filter);
      setPages(priorPage.pages);
      setError("");
    } else setDraft(filter);
    if (!job && view === "grid") setResumeFocus("grid");
  }
  function resetFilter() {
    // WebKit can retain a DOM caret in the blurred filter. While its reset
    // button is inert, an arrow key would otherwise refocus the old editor.
    const caret = window.getSelection();
    if (
      caret?.anchorNode &&
      box.current
        ?.querySelector(".filter .cm-content")
        ?.contains(caret.anchorNode)
    )
      caret.removeAllRanges();
    focusAfterLookup.current = true;
    setDraft("");
    applyFilter("");
  }
  function visit(item: Recent) {
    focusAfterLookup.current = true;
    const sameOrder = item.order === order;
    revisit.current = sameOrder ? item.position : undefined;
    setFilter(item.filter);
    setDraft(item.filter);
    if (sameOrder) setPages(item.pages);
    else first();
    reload();
  }
  function applyFilter(condition: string) {
    setFilter(condition.trim());
    first();
    reload();
  }
  function compareFilter() {
    if (!object || job || isRedis) return;
    props.openRelated(t, { filter: draft.trim(), sort, desc, limit });
    // The comparison owns its condition. Keep the original tab and its
    // selection exactly as they were before typing the new predicate.
    if (!error) setDraft(filter);
  }
  function first() {
    setPages([{ offset: 0, cursor: "" }]);
  }
  function browseRequest(): Request {
    return {
      action: describe ? "describe" : "browse",
      database: t.database,
      schema: object!.schema,
      object: object!.name,
      filter,
      sort,
      desc,
      limit,
      offset,
      cursor,
    };
  }
  // A later count can invalidate the last page without changing its
  // offset. Refresh it only on an explicit navigation, never on count.
  const pageEnd = BigInt(offset + data.rows.length);
  const pageChanged =
    !!total &&
    !!out &&
    !isRedis &&
    (out.more ? total.value <= pageEnd : total.value !== pageEnd);
  const hasNextPage =
    total && !isRedis ? total.value > BigInt(offset + limit) : !!out?.more;
  async function jumpToRow(position: number) {
    if (running.current || !ready) return;
    const row = position % limit;
    const start = position - row;
    if (start !== offset || pageChanged) {
      // Remember the requested destination before awaiting the page. If the
      // user leaves, focus belongs to the new tab until this one is reopened.
      focusPart.current = ".grid";
      return run({ ...browseRequest(), offset: start }, undefined, {
        kind: "jump",
        row,
      });
    }
    if (row >= data.rows.length) return missingPosition(position, list);
    setFind(false);
    setLookup("");
    setMatch(undefined);
    setSel({ row, col: sel?.col ?? (list ? 1 : 0), reveal: true });
    setResumeFocus("grid");
  }
  function stepPage(forward: boolean) {
    if (running.current || !ready || !out) return;
    const trail = adjacentPage(
      pages,
      forward,
      limit,
      {
        count: useCursor ? data.rows.length : limit,
        cursor: out.cursor,
        more: hasNextPage,
      },
      useCursor,
    );
    if (!trail) return;
    return run({ ...browseRequest(), ...trail.at(-1) }, undefined, {
      kind: "step",
      forward,
      pages: trail,
    }).then((issue) => {
      if (issue) notify(issue);
      return issue;
    });
  }
  function resizePage(size: number) {
    if (useCursor) {
      first();
      setLimit(size);
      return;
    }
    // Keep the active record, or the first visible row while scrolling.
    const top =
      view === "grid" ? Math.floor((tableLayout.y ?? 0) / ROW_HEIGHT) : 0;
    const position = offset + (sel?.row ?? top);
    const row = position % size;
    void run(
      { ...browseRequest(), offset: position - row, limit: size },
      undefined,
      { kind: "resize", row },
    ).then((issue) => {
      if (issue) notify(issue);
    });
  }
  function reload() {
    setRev((n) => n + 1);
  }
  function sortOn(name: string) {
    if (job) return;
    if (zset) {
      // A sorted set is always ordered by score, including its initial page.
      setSort("score");
      setDesc(!desc);
    } else if (sort === name && desc) {
      setSort("");
      setDesc(false);
    } else {
      setDesc(sort === name);
      setSort(name);
    }
    first();
  }
  async function cancelJob() {
    if (!job || job === canceling) return;
    setCanceling(job);
    try {
      await api.cancel(job);
    } catch (e) {
      if (running.current === job) {
        setCanceling("");
        notify("취소 요청 실패 · " + String(e));
      }
    }
  }
  async function run(
    request: Request,
    snapshot?: QuerySnapshot,
    turn?: PageTurn,
  ) {
    if (request.action === "browse") rememberPage();
    const returnFocus = request.action === "browse" && focusAfterLookup.current;
    focusAfterLookup.current = false;
    const focusNewRow = request.action === "browse" && firstInsert.current;
    const origin = focusNewRow || returnFocus ? document.activeElement : null;
    const lookupMayFocus = () =>
      returnFocus && (canFocusLookup() || document.activeElement === origin);
    firstInsert.current = false;
    const destination = revisit.current;
    revisit.current = undefined;
    const id = uid();
    if (running.current) void api.cancel(running.current);
    running.current = id;
    setJob(id);
    setError("");
    setFailedRun(undefined);
    const newFilter =
      request.action === "browse" &&
      lastPage.current &&
      request.filter !== lastPage.current.filter;
    if (snapshot) {
      props.busy(true);
    } else if (!newFilter && !turn) {
      // A changed filter keeps the last good page until the replacement
      // succeeds. Other changes can alter the shape, ordering or page.
      setOut(undefined);
      lastPage.current = null;
      setSel(undefined);
      setInspect(false);
    }
    if (!turn) setMatch(undefined);
    if (request.action !== "browse" || newFilter) {
      setFind(false);
      setLookup("");
    }
    const start = performance.now();
    // Only explicit console executions enter the session log. Confirming a
    // write resubmits it and must not leave two receipts for one command.
    const record = (outcome: Pick<Snippet, "result" | "ms" | "issue">) => {
      if (snapshot)
        props.record({
          id: p.id,
          database: t.database,
          query: snapshot.query,
          label: t.title,
          limit: snapshot.limit,
          date: Date.now(),
          ...outcome,
        });
    };
    try {
      const result = await api.run(p.id, request, id);
      if (running.current !== id) return;
      let restored: Selection | undefined;
      let reopen = false;
      if (request.action === "browse") {
        if (lookupMayFocus()) {
          const hasRows = result.rows.length || result.documents.length;
          setResumeFocus(hasRows && view === "grid" ? "grid" : "filter");
        }
        const identity = pageIdentity(request);
        const pageSize = request.limit ?? limit;
        if (
          !isRedis &&
          (t.browse?.filter !== filter ||
            t.browse.sort !== sort ||
            t.browse.desc !== desc ||
            t.browse.limit !== pageSize)
        )
          props.rememberBrowse({ filter, sort, desc, limit: pageSize });
        // Rotate only on success. Failed requests, drafts and cancellations
        // must not displace the last known working filter.
        if (newFilter && lastPage.current && !isRedis) {
          const previous: Recent = {
            ...lastPage.current,
            position: resumePage.current ?? undefined,
          };
          setRecent((entries) =>
            [
              previous,
              ...entries.filter(
                (item) =>
                  item.filter !== filter && item.filter !== previous.filter,
              ),
            ].slice(0, 8),
          );
        }
        // Commit the new page and its coordinates together. An unreachable
        // row, cancellation or failed request must leave the old page intact.
        let loaded = pages;
        if (turn) {
          const start = request.offset ?? 0;
          if (isRedis && result.documents[0]?.type !== kind) {
            first();
            reload();
            notify("키 유형이 바뀌어 첫 페이지를 다시 조회합니다.");
            return;
          }
          const grid = asGrid(result, isMongo);
          if (turn.kind === "jump") {
            if (turn.row >= grid.rows.length) {
              if (total && total.value > BigInt(start + turn.row))
                setTotal(undefined);
              return missingPosition(start + turn.row, list);
            }
            setFind(false);
            setLookup("");
          }
          if (turn.kind === "resize") {
            // An insertion or deletion can move a record. Only reselect
            // an intact range with the same primary keys and columns.
            restored =
              list && out
                ? resizeListSelection(out, result, sel)
                : restoreCells(
                    resumePage.current?.cells,
                    grid,
                    isRedis ? kind : undefined,
                  );
            if (restored) restored.reveal = true;
            else if (sel && !find) setReselectOn(outputId + 1);
          } else if (
            grid.rows.length &&
            (turn.kind === "jump" || (sel && !find && view === "grid"))
          ) {
            const name = data.columns[sel?.col ?? (list ? 1 : 0)]?.name;
            const col = grid.columns.findIndex((c) => c.name === name);
            const row =
              turn.kind === "step"
                ? turn.forward
                  ? 0
                  : grid.rows.length - 1
                : turn.row;
            if (col >= 0 || turn.kind === "jump")
              restored = { row, col: Math.max(0, col), reveal: true };
          }
          loaded =
            turn.kind === "step" ? turn.pages : [{ offset: start, cursor: "" }];
          restoring.current =
            start !== offset || request.cursor !== cursor || pageSize !== limit;
          setPages(loaded);
          setLimit(pageSize);
          setMatch(undefined);
          reopen = !!restored && inspect;
          if (
            canFocusLookup() ||
            document.activeElement === box.current?.querySelector(".grid") ||
            document.activeElement?.closest(".result-foot, .jsonview pre")
          ) {
            if (find && turn.kind !== "jump") setResumeFocus("find");
            else if (view === "json") setResumeFocus("json");
            else if (view === "grid")
              setResumeFocus(restored ? "grid" : "emptySelection");
          }
        }
        // A new page can disprove an earlier count if another session has
        // added or deleted rows. Never keep an impossible last-row shortcut.
        const end =
          (request.offset ?? 0) +
          (isMongo ? result.documents.length : result.rows.length);
        if (
          !turn ||
          (total &&
            (result.more
              ? total.value <= BigInt(end)
              : total.value !== BigInt(end)))
        )
          setTotal(undefined);
        lastPage.current = {
          filter,
          pages: loaded,
          identity,
          order: JSON.stringify([sort, desc, pageSize]),
        };
        const saved = destination ?? resumePage.current;
        resumePage.current = null;
        const samePage = saved?.identity === identity;
        if (samePage && saved.cells && !turn) {
          restored = restoreCells(
            saved.cells,
            asGrid(result, isMongo),
            isRedis ? String(result.documents[0]?.type) : undefined,
          );
          reopen = !!restored && saved.inspect;
        }
        // Keyboard navigation can resume even when there is no reliable
        // row identity (for example a list index or a newly inserted row).
        if (
          !turn &&
          samePage &&
          saved.focused &&
          view === "grid" &&
          (document.activeElement === document.body ||
            document.activeElement === box.current?.querySelector(".grid"))
        )
          setResumeFocus(restored ? "grid" : "emptySelection");
        if (
          focusNewRow &&
          view === "grid" &&
          (result.rows.length || (isMongo && result.documents.length)) &&
          (canFocusLookup() || document.activeElement === origin)
        )
          setResumeFocus("grid");
        setTableLayout(
          samePage
            ? {
                ...saved.layout,
                widths: tableLayout.widths,
                frozen: tableLayout.frozen,
                search: reopen ? saved.layout.search : undefined,
              }
            : {
                widths: tableLayout.widths,
                frozen: tableLayout.frozen,
                x: turn ? tableLayout.x : undefined,
                y:
                  turn?.kind === "resize" && !restored
                    ? turn.row * ROW_HEIGHT
                    : undefined,
              },
        );
      }
      setOut(result);
      setGroup(undefined);
      setSel(restored);
      setInspect(reopen);
      setOutputId((n) => n + 1);
      if (snapshot) {
        const activeResult = resultIndex
          ? result.extraResults?.[resultIndex - 1]
          : result;
        const keepChart =
          view === "chart" &&
          activeResult &&
          remapChart(
            chart,
            fields,
            chartColumns(asGrid(activeResult, isMongo), activeResult.documents),
          );
        setView(keepChart ? "chart" : "grid");
        resultViews.current.clear();
        if (snapshot.query !== lastRun?.query) setFormats({});
        setResultIndex(keepChart ? resultIndex : 0);
        setLastRun({
          ...snapshot,
          confirmed: request.confirmed,
          completedAt: Date.now(),
        });
        record({
          ms: result.elapsedMs,
          result: resultLabel(result),
        });
        if (request.confirmed) props.refreshTree();
      }
    } catch (e) {
      if (running.current !== id) return;
      if (turn) return diagnostic(String(e)).summary;
      if (lookupMayFocus()) setResumeFocus("filter");
      if (String(e) === "QUARRY_CONFIRM_REQUIRED" && snapshot)
        setConfirm(snapshot);
      else {
        const message = String(e);
        record({
          ms: Math.round(performance.now() - start),
          issue: {
            status: message.startsWith("응답 대기를 취소했습니다")
              ? "대기 취소"
              : "실패",
            message: message.slice(0, 16384),
          },
        });
        setFailedRun(snapshot);
        setError(message);
      }
    } finally {
      if (running.current === id) {
        if (snapshot) props.busy(false);
        setJob("");
        running.current = "";
      }
    }
  }
  function execute(query: string, statement?: SourceLocation) {
    const position =
      statement ??
      (query !== text ? editor.current?.selectedSource() : undefined);
    submit({
      query,
      source: text,
      limit,
      from: position?.from ?? 0,
      statementLines: position?.lines,
    });
  }
  // The editor remains usable during a request. Confirm exactly the text and
  // limit submitted, even if the editor has since moved to the next query.
  function submit(snapshot: QuerySnapshot, confirmed = false) {
    const { query, limit } = snapshot;
    if (!query.trim() || running.current) return;
    run(
      { action: "execute", database: t.database, query, limit, confirmed },
      snapshot,
    );
  }
  useLayoutEffect(
    () => () => {
      const job = running.current;
      running.current = "";
      if (job) void api.cancel(job);
    },
    [],
  );
  useLayoutEffect(() => {
    if (!object) return;
    if (restoring.current) {
      restoring.current = false;
      return;
    }
    run(browseRequest());
  }, [describe, limit, filter, sort, desc, offset, cursor, rev]);
  useEffect(() => {
    if (props.revision > 0 && prevRev.current !== props.revision) {
      prevRev.current = props.revision;
      firstInsert.current = props.insertedHere && !data.rows.length;
      setReselectOn(props.reselectHere ? outputId + 1 : undefined);
      reload();
    }
  }, [props.revision]);
  useLayoutEffect(() => {
    if (!active) return;
    const resized = previousExpansion.current !== expanded;
    previousExpansion.current = expanded;
    if (resized) {
      if (expanded) focusGrid();
      else editor.current?.focus();
      return;
    }
    const part = focusPart.current;
    if (part) {
      const dest = box.current?.querySelector<HTMLElement>(part);
      if (dest?.getClientRects().length) {
        if (part === ".cm-content") editor.current?.focus();
        else dest.focus({ preventScroll: true });
        return;
      }
      if (view === "grid" && out) {
        focusGrid();
        return;
      }
    }
    if (!object && !expanded) editor.current?.focus();
  }, [active, expanded]);
  useLayoutEffect(() => {
    if (!fixRequested || expanded) return;
    setFixRequested(false);
    if (!active || !failedRun) return;
    const target = failedPosition && {
      source: text,
      query: failedRun.query,
      from: failedPosition.from,
    };
    if (!editor.current?.focusError(error, target))
      notify("오류 위치를 찾지 못했습니다. 수정할 부분을 직접 선택하세요.");
  }, [fixRequested, expanded, active]);
  // A text match takes precedence over a tab's saved grid focus, including
  // when the current tab is selected again and the editor is collapsed.
  const lastHit = useRef<TextHit>(undefined);
  useLayoutEffect(() => {
    const hit = props.queryHit;
    if (!hit || !active || lastHit.current === hit || !editor.current) return;
    if (expanded) {
      setExpanded(false);
      return;
    }
    lastHit.current = hit;
    editor.current.revealHit(hit);
  }, [props.queryHit, active, expanded]);
  useEffect(() => {
    if (!active) return;
    function keydown(e: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return;
      if (e.defaultPrevented || e.isComposing) return;
      const mod = e.metaKey || e.ctrlKey;
      if (
        mod &&
        !e.shiftKey &&
        !e.altKey &&
        e.key.toLowerCase() === "g" &&
        ready &&
        !(e.target as HTMLElement).closest(
          "input, textarea, [contenteditable], [role=menu]",
        )
      ) {
        const range = box.current?.querySelector<HTMLButtonElement>(
          ".page-range > button",
        );
        if (range) {
          e.preventDefault();
          range.click();
        }
      }
      if (
        mod &&
        e.key.toLowerCase() === "l" &&
        object &&
        !isRedis &&
        !describe
      ) {
        e.preventDefault();
        editor.current?.selectAll();
      }
      if (
        mod &&
        e.key.toLowerCase() === "f" &&
        ready &&
        view !== "chart" &&
        (object || !(e.target as HTMLElement).closest(".quarry-editor"))
      ) {
        e.preventDefault();
        findInPage();
      }
      if (mod && !e.altKey && e.key.toLowerCase() === "s" && !object) {
        e.preventDefault();
        setSaving(e.shiftKey ? "copy" : "save");
      }
      if ((e.metaKey || e.ctrlKey) && e.key === "r" && object) {
        e.preventDefault();
        reload();
      }
      if (e.key === "Escape" && !(e.target as HTMLElement).closest(".filter")) {
        if (priorPage && error) restoreFilter();
        else if (find) closeFind();
        else if (inspect && view === "grid" && sel) {
          if (
            e.target === document.body ||
            (e.target as HTMLElement).closest(".inspector, .grid")
          ) {
            e.preventDefault();
            closeInspector();
          } else setInspect(false);
        } else if (expanded) {
          e.preventDefault();
          setExpanded(false);
        }
      }
    }
    window.addEventListener("keydown", keydown);
    return () => window.removeEventListener("keydown", keydown);
  }, [
    active,
    inspect,
    !!sel,
    find,
    ready,
    view,
    t.title,
    expanded,
    priorPage,
    error,
    job,
  ]);
  async function download(format: "sql" | "txt") {
    try {
      const done = await api.export(t.title, format, text);
      if (done) {
        notify("파일을 저장했습니다.");
        setExporting(false);
      }
    } catch (e) {
      notify("저장 실패 · " + String(e));
      setExporting(false);
    }
  }
  const cancel = (
    <button
      disabled={!job || job === canceling}
      className="stop"
      onClick={cancelJob}
    >
      <CircleStop size={14} />
      {job === canceling ? "취소 요청 중" : "대기 취소"}
    </button>
  );
  const progress = job && (
    <div className="center result-pending" key={job}>
      <Spinner />
      <RunClock console={!object} />
    </div>
  );
  const count = data.rows.length;
  const editingObject = !!object && !describe;
  const pendingFilter = draft.trim() !== filter;
  const canFind = ready && !!count && view !== "chart";
  const searchButton = (
    <IconBtn
      title={shortcut("현재 페이지에서 찾기 (⌘F)")}
      className={find && canFind ? "on" : ""}
      disabled={!canFind}
      onClick={() => (find ? closeFind() : findInPage())}
    >
      <Search />
    </IconBtn>
  );
  const emptyPage = (
    <div className="empty-body">
      {filter && editingObject ? (
        <ListFilter size={22} />
      ) : (
        <Table2 size={22} />
      )}
      {editingObject && (offset > 0 || pages.length > 1) ? (
        <>
          <strong>이 페이지에 남은 행이 없습니다.</strong>
          <button onClick={first}>첫 페이지로</button>
        </>
      ) : editingObject && filter ? (
        <>
          <strong>조건과 일치하는 결과가 없습니다.</strong>
          <button
            onMouseDown={(event) => {
              // WebKit otherwise focuses the empty parent grid, making it
              // appear ready for navigation before the new rows arrive.
              if (event.button !== 0) return;
              event.preventDefault();
              event.currentTarget.focus({ preventScroll: true });
            }}
            onClick={resetFilter}
          >
            조건 지우고 다시 조회
          </button>
        </>
      ) : (
        <strong>표시할 데이터가 없습니다.</strong>
      )}
    </div>
  );
  function copyConsole() {
    if (!text.trim()) return;
    const selected = editor.current?.selection();
    props.copyConsole(
      text,
      limit,
      selected?.trim() && selected !== text ? selected : undefined,
    );
  }
  useImperativeHandle(props.copyCommand, () => copyConsole);
  const controlledText = useRef<string | undefined>(undefined);
  const [lookup, setLookup] = useState("");
  useControlPane(active, {
    id: t.uid,
    busy: !!job,
    pending: !!(object && pendingFilter) || !!confirm,
    issue: confirm
      ? "User confirmation required"
      : error || (find && lookup && !searchMatch ? "No match" : ""),
    root: box.current,
    cancel: cancelJob,
    selection: sel
      ? { column: data.columns[sel.col]?.name, range: !!sel.anchor }
      : null,
    summary: {
      view,
      rows: count,
      offset: offset || undefined,
      busy: job ? true : undefined,
      cell: sel ? [sel.row + 1, sel.col + 1] : undefined,
      inspect: inspect || undefined,
    },
    apply(settings) {
      check(
        editingObject && !pendingFilter && !isRedis,
        "Need a data tab without a filter draft",
      );
      if (settings.filter !== undefined) {
        setDraft(settings.filter);
        setFilter(settings.filter);
      }
      if (settings.sort !== undefined) {
        setSort(settings.sort);
        setDesc(!!settings.desc);
      }
      first();
      if (error) reload();
    },
    act([op, a, b]) {
      if (op === "edit") {
        check(
          !object && !text && !t.bookmarkId && !t.copyOf,
          "Open an empty scratch console",
        );
        controlledText.current = String(a);
        setText(String(a));
        reportDraft(String(a), limit);
        editor.current?.focus();
        return;
      }
      if (op === "run") {
        check(
          !object &&
            !!text.trim() &&
            controlledText.current === text &&
            !hasSelection,
          "Run only an unchanged quarry_use edit",
        );
        execute(text);
        return;
      }
      if (op === "focus" && a === "editor") {
        check(
          box.current?.querySelector(".cm-content")?.getClientRects().length,
          "No visible editor",
        );
        editor.current?.focus();
        return;
      }
      check(
        ready && !stale && !describe && !(object && pendingFilter),
        "Need current results",
      );
      if (op === "chart") {
        changeView("chart");
        return;
      }
      if (op === "export") {
        setExporting(true);
        return;
      }
      if (op === "page") {
        check(
          object && (a === "next" ? hasNextPage : a === "prev" && offset > 0),
          "Page unavailable",
        );
        return stepPage(a === "next");
      }
      if (op === "focus") {
        check(a === "grid", "Expected grid or editor");
        changeView("grid");
        setResumeFocus("grid");
        return;
      }
      check(view === "grid", "Focus grid first");
      if (op === "find") {
        check(canFind && !find, "Close existing search or load rows");
        setLookup(String(a));
        setFind(true);
        return;
      }
      if (op === "copy") {
        check(sel && row && !sel.anchor, "Select a single cell");
        return navigator.clipboard
          .writeText(display(row[sel.col]))
          .then(() => notify("셀 복사됨"));
      }
      check(op === "select" || op === "inspect", "Unsupported step");
      const r = a === undefined ? (sel?.row ?? 0) : Number(a) - 1;
      const col = a === undefined ? (sel?.col ?? 0) : Number(b ?? 1) - 1;
      check(r < count && col < data.columns.length, "Cell out of range");
      setSel({ row: r, col, reveal: true });
      setMatch(undefined);
      if (op === "inspect") openInspector();
      setResumeFocus("grid");
    },
  });
  const showPageQuery = object && !describe && !!out?.sourceQuery;
  const viewOptions = [
    ["grid", Table2, "데이터"],
    ["json", Braces, "JSON"],
    ["chart", ChartNoAxesColumn, "차트"],
    ["structure", ListTree, isMongo ? "인덱스" : "구조"],
  ] as const;
  return (
    <section
      className="workspace"
      hidden={!active}
      ref={box}
      onKeyDownCapture={(e) => {
        if (
          !editingObject ||
          !e.altKey ||
          e.metaKey ||
          e.ctrlKey ||
          e.shiftKey ||
          e.nativeEvent.isComposing ||
          !["PageDown", "PageUp"].includes(e.key) ||
          !(e.target as HTMLElement).matches(
            ".grid, .page-find input, .jsonview pre",
          )
        )
          return;
        e.preventDefault();
        e.stopPropagation();
        if (!e.repeat) stepPage(e.key === "PageDown");
      }}
      onFocusCapture={(e) => {
        const target = e.target;
        if (!e.currentTarget.contains(target) || target.closest("dialog"))
          return;
        const part = [
          ".cm-content",
          ".cm-search input[name=search]",
          ".cm-search input[name=replace]",
          ".grid",
          ".page-find input",
          ".jsonview pre",
          ".inspector input",
        ].find((selector) => target.matches(selector));
        if (part) focusPart.current = part;
      }}
    >
      <div className="worktop">
        <button
          className="crumb"
          onClick={props.configure}
          title={p.host + ":" + p.port + " · 연결 설정"}
        >
          <Brand engine={p.engine} size={17} />
          <TreeLabel name={p.name} title={null} />
        </button>
        <ChevronRight size={13} />
        <button
          className="plain database-path"
          aria-haspopup="dialog"
          aria-label={database + "에서 객체 열기"}
          title={
            p.name +
            " · " +
            database +
            (props.objects?.length
              ? " · 이 DB에서 열기"
              : " · 불러온 객체 없음")
          }
          disabled={!props.objects?.length}
          onClick={(event) => {
            event.currentTarget.focus({ preventScroll: true });
            setChoosingObject(true);
          }}
        >
          <Database size={14} />
          <TreeLabel name={database} title={null} />
          {!!props.objects?.length && <ChevronDown size={12} />}
        </button>
        {choosingObject && (
          <DatabaseObjects
            tab={t}
            profile={p}
            objects={props.objects ?? []}
            browse={props.browseObject}
            prepare={props.openConsole}
            close={() => setChoosingObject(false)}
          />
        )}
        {object?.schema && (
          <>
            <ChevronRight size={13} />
            <TreeLabel name={object.schema} />
          </>
        )}
        <ChevronRight size={13} />
        <strong className="ell">
          <TreeLabel name={t.title} />
        </strong>
        <span className="spacer" />
        <button
          className={"mode-chip plain " + (p.readOnly ? "read-only" : "")}
          onClick={props.configure}
          title="연결 설정 열기"
        >
          {p.readOnly ? <LockKeyhole size={12} /> : <PenLine size={12} />}
          {p.readOnly ? "읽기 전용" : "쓰기 가능"}
        </button>
        {!object && (
          <button
            className="plain copy-console"
            aria-label="다른 연결에서 열기"
            aria-haspopup="dialog"
            title="다른 연결이나 DB의 새 콘솔에서 열기"
            disabled={!text.trim()}
            onClick={(e) => {
              e.currentTarget.focus({ preventScroll: true });
              copyConsole();
            }}
          >
            <CopyPlus size={15} />
            <span>다른 연결에서 열기</span>
          </button>
        )}
        {object && (
          <button
            className="plain open-sql"
            disabled={!!job}
            title={
              showPageQuery
                ? isRedis
                  ? "현재 키의 조회 명령 열기"
                  : "적용된 조건과 정렬로 현재 페이지의 쿼리 열기"
                : "기본 조회 콘솔 열기"
            }
            onClick={() =>
              props.openConsole(
                t,
                showPageQuery ? out?.sourceQuery : undefined,
                limit,
              )
            }
          >
            <SquareTerminal size={15} />
            콘솔 열기
          </button>
        )}
      </div>
      {object ? (
        <div className="toolrow">
          <div className="segments">
            {viewOptions.map(([key, Icon, title]) =>
              key === "structure" && isRedis ? null : (
                <button
                  title={title}
                  aria-label={title}
                  aria-pressed={view === key}
                  className={view === key ? "sel" : ""}
                  key={key}
                  onClick={() => changeView(key)}
                >
                  <Icon size={15} />
                  <span>{title}</span>
                </button>
              ),
            )}
          </div>
          <span className="spacer" />
          {searchButton}
          {job ? (
            cancel
          ) : (
            <IconBtn title={shortcut("데이터 새로고침 (⌘R)")} onClick={reload}>
              <RefreshCw />
            </IconBtn>
          )}
          {!describe && (
            <>
              {isRedis && (
                <IconBtn
                  title="만료 시간 설정"
                  disabled={!canWrite || !ready}
                  onClick={() => change("ttl")}
                >
                  <Timer />
                </IconBtn>
              )}
              {canWrite && kind !== "string" && (
                <button
                  className="plain add-row"
                  disabled={!canInsert}
                  onClick={() => change(isRedis ? "update" : "insert", false)}
                >
                  <Plus size={16} />
                  {isRedis ? "요소 추가" : isMongo ? "문서 추가" : "행 추가"}
                </button>
              )}
              <IconBtn
                title={
                  !hasKey && out ? "기본 키가 없습니다" : "선택 항목 편집 (F2)"
                }
                aria-label={
                  !hasKey && out ? "기본 키가 없습니다" : "선택 항목 편집"
                }
                aria-keyshortcuts="F2"
                disabled={!canEdit}
                onClick={() => change("update")}
              >
                <Pencil />
              </IconBtn>
              {(!isRedis || entryKind) && (
                <IconBtn
                  className={isRedis ? "delete-entry" : undefined}
                  title={
                    isRedis
                      ? kind === "hash"
                        ? "선택한 필드 삭제"
                        : "선택한 멤버 삭제"
                      : "선택 항목 삭제"
                  }
                  disabled={isRedis ? !canRemoveEntry : !canRemove}
                  onClick={() => change(isRedis ? "removeEntry" : "delete")}
                >
                  <Trash2 />
                  {isRedis && (
                    <span>{kind === "hash" ? "필드 삭제" : "멤버 삭제"}</span>
                  )}
                </IconBtn>
              )}
              <i className="sep" />
            </>
          )}
          <IconBtn
            title="내보내기"
            disabled={!ready || !data.columns.length}
            onClick={openExport}
          >
            <Download />
          </IconBtn>
          <IconBtn
            title="상세 패널"
            disabled={view !== "grid" || !count}
            className={inspect ? "on" : ""}
            onClick={() => {
              if (inspect && sel) return closeInspector();
              if (!sel) setSel({ row: 0, col: 0 });
              openInspector();
              setResumeFocus("grid");
            }}
          >
            <PanelRight />
          </IconBtn>
        </div>
      ) : (
        <>
          <ConsolePane
            active={active}
            expanded={expanded}
            hasError={!!error}
            toolbar={
              <div className="console-actions">
                {job ? (
                  cancel
                ) : (
                  <button
                    className="primary"
                    disabled={!text.trim()}
                    onClick={() => editor.current?.run()}
                  >
                    <Play size={13} fill="currentColor" />
                    {hasSelection
                      ? "선택 실행"
                      : isSql
                        ? "전체 실행"
                        : "실행"}{" "}
                    <kbd>{shortcut("⌘ ↵")}</kbd>
                  </button>
                )}
                {isSql && (
                  <button
                    className="plain run-statement"
                    disabled={!!job || !text.trim()}
                    aria-label="현재 문장 실행"
                    aria-keyshortcuts="Alt+Enter"
                    title={shortcut("커서가 있는 SQL 문장 실행 (⌥↵)")}
                    onClick={() => editor.current?.runStatement()}
                  >
                    <ListVideo size={16} />
                    <span>문장 실행</span>
                    <span className="statement-lines">
                      {statementLines && `${statementLines}줄`}
                    </span>
                    <kbd>{shortcut("⌥↵")}</kbd>
                  </button>
                )}
                <button
                  className="plain assist-trigger"
                  title={shortcut("쿼리 어시스트 열기 (⌘J 또는 Ctrl+Space)")}
                  aria-label="쿼리 어시스트"
                  aria-keyshortcuts={
                    platform === "windows"
                      ? "Control+J Control+Space"
                      : "Meta+J Control+Space"
                  }
                  onClick={() => editor.current?.assist()}
                >
                  <ListStart size={15} />
                  <span>쿼리 어시스트</span>
                  <kbd>{shortcut("⌘ J")}</kbd>
                </button>
                {isSql && (
                  <button
                    className="plain select-statement"
                    title={shortcut("커서가 있는 SQL 문장 선택 (⇧⌘L)")}
                    aria-label="현재 문장 선택"
                    disabled={!text.trim()}
                    onClick={() => editor.current?.selectStatement()}
                  >
                    <TextSelect size={15} />
                    <span>문장 선택</span>
                  </button>
                )}
                <i className="sep" />
                <IconBtn
                  title="쿼리 정렬"
                  onClick={() =>
                    editor.current?.format().catch((e) => notify(String(e)))
                  }
                >
                  <WandSparkles />
                </IconBtn>
                <IconBtn
                  title={shortcut("쿼리 저장 (⌘S)")}
                  onClick={() => setSaving("save")}
                >
                  <BookMarked />
                </IconBtn>
                <IconBtn
                  title="쿼리 파일로 저장"
                  onClick={() => download(isSql ? "sql" : "txt")}
                >
                  <Download />
                </IconBtn>
                <span className="spacer" />
                <small>
                  {isMongo
                    ? "MongoDB JSON 명령"
                    : isRedis
                      ? "Redis 명령"
                      : "SQL"}{" "}
                  · 최대
                </small>
                <select
                  aria-label="최대 행 수"
                  value={limit}
                  onChange={(e) => {
                    const cap = +e.target.value;
                    setLimit(cap);
                    reportDraft(text, cap);
                  }}
                >
                  {pageSizes.map((v) => (
                    <option value={v} key={v}>
                      {v}행
                    </option>
                  ))}
                </select>
              </div>
            }
          >
            <Editor
              engine={p.engine}
              value={text}
              onChange={(value, changes, doc) => {
                if (value !== controlledText.current)
                  controlledText.current = undefined;
                setText(value);
                moveFailure(value, changes, doc);
                moveResult(value, changes, doc);
                reportDraft(value, limit);
              }}
              selectionChanged={setHasSelection}
              statementChanged={setStatementLines}
              failure={
                error && failedRun && failedPosition
                  ? { error, query: failedRun.query, from: failedPosition.from }
                  : undefined
              }
              onStatementMiss={(reason) =>
                notify(
                  reason ??
                    "SQL 문장을 찾지 못했습니다. 실행할 부분을 직접 선택하세요.",
                )
              }
              run={execute}
              api={editor}
              catalog={catalog}
              autoAssist={props.autoAssist}
              theme={props.theme}
            />
          </ConsolePane>
          <div className="results-bar">
            <strong aria-live="polite">
              {stale || (job && out) ? "이전 실행 결과" : "실행 결과"}
            </strong>
            {stale && !job && !error && (
              <small className="stale">편집 후 미실행</small>
            )}
            {out && (
              <>
                <i className="sep" />
                {viewOptions.slice(0, 3).map(([key, Icon, label]) => (
                  <IconBtn
                    key={key}
                    title={label}
                    disabled={!!job}
                    aria-pressed={view === key}
                    onClick={() => changeView(key)}
                    className={view === key ? "on" : ""}
                  >
                    <Icon />
                  </IconBtn>
                ))}
              </>
            )}
            <span className="spacer" />
            {out &&
              lastRun &&
              (liveSource ? (
                <>
                  <button
                    className="plain executed"
                    title="편집기에서 실행문 선택"
                    onClick={jumpToSource}
                    disabled={!!job}
                  >
                    <LocateFixed size={14} />
                    {liveSource.lines.includes("–")
                      ? liveSource.lines + "줄로 이동"
                      : liveSource.lines + "번째 줄로 이동"}
                  </button>
                  <IconBtn
                    title="실행문 보기"
                    onClick={showPreview}
                    disabled={!!job}
                  >
                    <SquareTerminal />
                  </IconBtn>
                </>
              ) : (
                <button
                  disabled={!!job}
                  className="plain executed"
                  onClick={showPreview}
                  title="이 결과를 만든 명령 확인"
                >
                  <SquareTerminal size={14} />
                  실행문 보기
                </button>
              ))}
            {out && searchButton}
            {out && (
              <IconBtn
                title="결과 내보내기"
                disabled={!!job || !data.columns.length}
                onClick={openExport}
              >
                <Download />
              </IconBtn>
            )}
            {out && !!data.columns.length && (
              <IconBtn
                disabled={!!job}
                title={expanded ? "편집기 복원 (Esc)" : "결과 확대"}
                aria-label={expanded ? "편집기 복원" : "결과 확대"}
                aria-pressed={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                {expanded ? <Minimize2 /> : <Maximize2 />}
              </IconBtn>
            )}
          </div>
          {!!batch?.extraResults?.length && (
            <div
              ref={resultStrip}
              onWheel={scrollTabs}
              className="result-tabs"
              role="tablist"
              aria-label="쿼리 결과"
            >
              {[batch, ...batch.extraResults].map((item, i) => (
                <button
                  type="button"
                  role="tab"
                  key={i}
                  aria-controls={t.uid + "-result"}
                  aria-selected={i === resultIndex}
                  tabIndex={i === resultIndex ? 0 : -1}
                  disabled={!!job}
                  title={item.columns.map((c) => c.name).join(", ")}
                  aria-label={"결과 " + (i + 1)}
                  onClick={() => selectResult(i)}
                  onKeyDown={(e) => {
                    if (
                      !["ArrowLeft", "ArrowRight", "Home", "End"].includes(
                        e.key,
                      )
                    )
                      return;
                    e.preventDefault();
                    const tabs =
                      e.currentTarget.parentElement!.querySelectorAll<HTMLButtonElement>(
                        "button",
                      );
                    const next =
                      e.key === "Home"
                        ? 0
                        : e.key === "End"
                          ? tabs.length - 1
                          : (i +
                              tabs.length +
                              (e.key === "ArrowRight" ? 1 : -1)) %
                            tabs.length;
                    tabs[next].focus();
                    selectResult(next);
                  }}
                >
                  결과 {i + 1} <span className="ell">{layouts[i].hint}</span>
                  <small>
                    {item.rows.length}
                    {item.more ? "+" : ""}행
                  </small>
                </button>
              ))}
            </div>
          )}
        </>
      )}
      {editingObject &&
        (isRedis ? (
          <div className="redismeta">
            <KeyDisplay message={out?.message ?? ""} />
            {reselectOn === outputId &&
              !sel &&
              kind === "list" &&
              view === "grid" &&
              data.rows.length > 0 && (
                <span className="ell list-reselect" role="status">
                  수정할 항목을 다시 선택하세요.
                </span>
              )}
            {zset && view !== "chart" && (
              <button
                className="plain"
                title={desc ? "낮은 점수순으로 전환" : "높은 점수순으로 전환"}
                disabled={!!job}
                onClick={() => sortOn("score")}
              >
                {desc ? "높은 점수순" : "낮은 점수순"}
              </button>
            )}
            {canWrite && (
              <button
                className="plain delete-key"
                disabled={!canRemove}
                title="키와 모든 항목 삭제"
                onClick={() => change("delete")}
              >
                <Trash2 size={13} /> 키 전체 삭제
              </button>
            )}
          </div>
        ) : (
          <form
            className={
              "filter " +
              (filter ? "filtered" : "") +
              (pendingFilter ? " pending" : "")
            }
            onSubmit={(e) => {
              e.preventDefault();
              applyFilter(draft);
            }}
            onKeyDownCapture={(e) => {
              if (
                e.key !== "Enter" ||
                (e.target as HTMLElement).closest(".filter-history") ||
                !e.altKey ||
                e.metaKey ||
                e.ctrlKey ||
                e.shiftKey ||
                e.nativeEvent.isComposing ||
                e.keyCode === 229
              )
                return;
              e.preventDefault();
              e.stopPropagation();
              if (!e.repeat) compareFilter();
            }}
          >
            {recent.length ? (
              <RecentFilters
                entries={recent}
                engine={p.engine}
                disabled={!active || !!job || pendingFilter || !!error}
                offset={(item) =>
                  item.order === order ? item.pages.at(-1)!.offset : 0
                }
                choose={visit}
                edit={(item) => {
                  setDraft(item.filter);
                  setResumeFocus("filter");
                }}
                compare={(item) =>
                  props.openRelated(t, {
                    filter: item.filter,
                    sort,
                    desc,
                    limit,
                  })
                }
              />
            ) : (
              <Filter size={14} />
            )}
            <b
              title={shortcut(
                "필터 조건 입력 (⌘L) · Enter 적용 · Esc 편집 취소",
              )}
            >
              {isMongo ? "FILTER" : "WHERE"}
            </b>
            <Editor
              api={editor}
              engine={p.engine}
              catalog={catalog}
              theme={props.theme}
              autoAssist={props.autoAssist}
              value={draft}
              onChange={setDraft}
              run={applyFilter}
              filter={{
                columns: assistedColumns,
                cancel: restoreFilter,
                hint: isMongo
                  ? '{"status":"paid"}'
                  : "조건을 입력하세요  ·  " +
                    (data.columns.some((c) => c.name === "status")
                      ? "status = 'paid'"
                      : (data.columns[0]?.name ?? "id") + " IS NOT NULL"),
              }}
            />
            {pendingFilter && (
              <small className="pending-label" title="Esc로 편집 취소">
                미적용
              </small>
            )}
            <IconBtn
              type="button"
              aria-label="필터 어시스트"
              title={shortcut("필터 어시스트 열기 (⌘J 또는 Ctrl+Space)")}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.current?.assist()}
            >
              <ListStart />
            </IconBtn>
            {(draft || filter) && (
              <IconBtn
                title={shortcut("새 탭에서 조회 (⌥↵)")}
                aria-label="새 탭에서 조회"
                type="button"
                disabled={!!job}
                onClick={compareFilter}
              >
                <ExternalLink />
              </IconBtn>
            )}
            {(draft || filter) && (
              <IconBtn title="필터 초기화" type="button" onClick={resetFilter}>
                <X />
              </IconBtn>
            )}
            <span className="filter-action">
              {pendingFilter || error ? (
                <button
                  type="submit"
                  className="plain"
                  title="필터 적용 (Enter)"
                >
                  적용 <ArrowRight size={13} />
                </button>
              ) : filter ? (
                !job && (
                  <small className="applied-label" title={filter}>
                    <CircleCheck size={12} />
                    적용됨
                  </small>
                )
              ) : (
                <kbd>{shortcut("⌘ L")}</kbd>
              )}
            </span>
          </form>
        ))}
      {comparing && props.baseRow && (
        <RowCompare
          base={props.baseRow}
          current={comparing}
          close={() => setComparing(undefined)}
          replace={(row) => {
            props.setBaseRow(row);
            setComparing(undefined);
          }}
        />
      )}
      {find && (
        <PageFind
          initial={lookup}
          notify={notify}
          data={data}
          thousands={describe ? noFormats : thousands}
          selection={sel}
          entries={view === "json" ? json().entries : undefined}
          pending={!!job}
          close={closeFind}
          onMatch={(hit, hasQuery, matchedCells) => {
            if (hit)
              setSel(
                view === "json"
                  ? { row: hit.row, col: sel?.col ?? 0, reveal: true }
                  : hit,
              );
            // A match on a shorter prefix is no longer safe to copy after
            // typing the rest of an order number or changing case options.
            else if (
              (view === "json" && (hasQuery || searchMatch)) ||
              (searchMatch && sel?.match)
            )
              setSel(undefined);
            setMatch((old) =>
              hit
                ? { ...hit, matchedCells, seq: (old?.seq ?? 0) + 1 }
                : undefined,
            );
          }}
        />
      )}
      {error && (
        <div className="workerror">
          <QueryError error={error} />
          <div className="actions">
            {object ? (
              priorPage ? (
                <button
                  onClick={restoreFilter}
                  title="마지막 성공 조건으로 복원 (Esc)"
                >
                  이전 조건 복원
                </button>
              ) : (
                <button onClick={reload}>다시 시도</button>
              )
            ) : (
              <button
                title="오류 위치로 이동 (편집기에서 F8)"
                aria-label="쿼리 수정"
                aria-keyshortcuts="F8"
                onClick={() => {
                  setExpanded(false);
                  setFixRequested(true);
                }}
              >
                <PenLine size={13} />
                쿼리 수정 <kbd aria-hidden="true">F8</kbd>
              </button>
            )}
            {editingObject && !isRedis && filter && (
              <>
                <button
                  onClick={() =>
                    editor.current?.focusError(error, {
                      query: filter,
                      source: filter,
                    })
                  }
                >
                  필터 수정
                </button>
                <button onClick={resetFilter}>필터 해제</button>
              </>
            )}
            <button onClick={() => copy(error, notify)}>
              <Copy size={13} />
              오류 복사
            </button>
          </div>
        </div>
      )}
      {job && (!out || !data.columns.length) ? (
        progress
      ) : !out ? (
        !error &&
        (priorIssue ? (
          <div className="center console-prompt prior-issue">
            <strong>이전 실행 기록 · {priorIssue.status}</strong>
            <span title={priorIssue.message}>
              {diagnostic(priorIssue.message).summary}
            </span>
            {priorIssue.status === "실패" && (
              <button
                onClick={() =>
                  editor.current?.focusError(priorIssue.message, {
                    source: text,
                    query: text,
                  })
                }
              >
                <PenLine size={13} />
                쿼리 수정
              </button>
            )}
          </div>
        ) : (
          <div className="center console-prompt">
            <SquareTerminal size={23} />
            <strong>쿼리를 실행하면 결과가 여기에 표시됩니다.</strong>
          </div>
        ))
      ) : !data.columns.length &&
        !count &&
        out.affected == null &&
        !out.message ? (
        emptyPage
      ) : !data.columns.length && !count ? (
        <div className="center">
          <Check size={18} />
          {out.message || "실행 완료"}{" "}
          {out.affected != null && " · " + out.affected + "행 반영"}
        </div>
      ) : (
        <div
          className="result-body"
          key={outputId + "-" + resultIndex}
          aria-busy={!!job}
          id={t.uid + "-result"}
          inert={!!job || !!priorPage}
          role={batch?.extraResults?.length ? "tabpanel" : undefined}
          aria-label={
            batch?.extraResults?.length
              ? "결과 " + (resultIndex + 1)
              : undefined
          }
        >
          {progress}
          <ResultView visible={view === "json"}>
            {() => (
              <JsonResult
                layout={layout?.json}
                {...json()}
                match={view === "json" ? searchMatch : undefined}
                select={
                  find
                    ? undefined
                    : (row) => setSel({ row, col: sel?.col ?? 0, reveal: true })
                }
                row={sel?.row}
                offset={pageOffset}
                notify={notify}
              />
            )}
          </ResultView>
          <ResultView visible={view === "chart"}>
            {() => (
              <Chart
                layout={layout?.chart}
                model={chartModel()}
                settings={chart}
                update={rememberChart}
                openGroup={setGroup}
              />
            )}
          </ResultView>
          <ResultView visible={view === "grid" || describe}>
            {() => (
              <>
                <Grid
                  active={active}
                  layout={layout?.grid}
                  empty={count ? undefined : emptyPage}
                  searchMatch={searchMatch}
                  data={data}
                  engine={p.engine}
                  foreignKeys={
                    isSql && editingObject ? out.foreignKeys : undefined
                  }
                  follow={isSql && editingObject ? follow : undefined}
                  thousands={describe ? noFormats : thousands}
                  toggleThousands={toggleThousands}
                  edit={canEdit ? () => change("update") : undefined}
                  duplicate={canDuplicate ? () => change("insert") : undefined}
                  removeEntry={
                    canRemoveEntry
                      ? {
                          label:
                            kind === "hash" ? "이 필드 삭제" : "이 멤버 삭제",
                          run: () => change("removeEntry"),
                        }
                      : undefined
                  }
                  condition={draft.trim()}
                  filter={
                    editingObject && !isRedis
                      ? (condition) => {
                          setDraft(condition);
                          if (!pendingFilter) {
                            focusAfterLookup.current = true;
                            applyFilter(condition);
                          } else setResumeFocus("filter");
                        }
                      : undefined
                  }
                  start={describe ? 0 : pageOffset}
                  sort={zset ? "score" : describe || isRedis ? "" : sort}
                  desc={desc}
                  sortAction={(name) =>
                    editingObject && (!isRedis || (zset && name === "score"))
                      ? () => sortOn(name)
                      : undefined
                  }
                  selection={sel}
                  select={setSel}
                  inspect={openInspector}
                  compare={compare}
                  notify={notify}
                />
                {inspect && sel && row && (
                  <Inspector
                    layout={layout?.grid}
                    compare={compare}
                    sel={sel}
                    select={setSel}
                    jump={(col) => {
                      setMatch(undefined);
                      setSel({ row: sel.row, col, reveal: true });
                      setResumeFocus("grid");
                    }}
                    data={data}
                    number={pageOffset + sel.row + 1}
                    edit={canEdit ? () => change("update") : undefined}
                    remove={
                      (isRedis ? canRemoveEntry : canRemove)
                        ? () => change(isRedis ? "removeEntry" : "delete")
                        : undefined
                    }
                    removeLabel={
                      isRedis
                        ? kind === "hash"
                          ? "필드 삭제"
                          : "멤버 삭제"
                        : undefined
                    }
                    close={closeInspector}
                    notify={notify}
                  />
                )}
              </>
            )}
          </ResultView>
        </div>
      )}
      {out && (
        <div
          className="result-foot"
          data-stale={stale}
          inert={!!job || !!priorPage}
        >
          {priorPage && <span className="stale">이전 결과 · 읽기 전용</span>}
          <span className="result-count" aria-live="polite">
            <span className="dot" />
            {out.affected != null && !data.columns.length && !count
              ? "변경 " + out.affected.toLocaleString()
              : count.toLocaleString()}
            행{out.more && !object ? " · 결과 제한" : ""}
            {object && useCursor && out.more && count < limit
              ? " · 다음 결과 있음"
              : ""}
          </span>
          {editingObject &&
            !isRedis &&
            !priorPage &&
            (out.more || offset > 0 || total) && (
              <PageTotal
                key={filter}
                target={t}
                filter={filter}
                total={total}
                report={setTotal}
                notify={notify}
              />
            )}
          {isSql &&
            !object &&
            batch?.affected != null &&
            data.columns.length > 0 && (
              <span>변경 {batch.affected.toLocaleString()}행</span>
            )}
          <span className="sep" />
          <Clock3 size={13} />
          {batch?.elapsedMs} ms
          {!isRedis && reselectOn === outputId && !sel && view === "grid" && (
            <span role="status" className="ell">
              행을 다시 선택하세요.
            </span>
          )}
          {sel && view === "grid" && (
            <>
              <span className="sep" />
              <SelectionSummary
                data={data}
                sel={sel}
                start={describe ? 0 : pageOffset}
                notify={notify}
              />
            </>
          )}
          {!object && batch?.message && data.columns.length > 0 && (
            <span className="ell" title={batch.message}>
              {batch.message}
            </span>
          )}
          <span className="spacer" />
          {editingObject && (
            <>
              <select
                aria-label="페이지 행 수"
                value={limit}
                onChange={(e) => resizePage(+e.target.value)}
              >
                {pageSizes.map((v) => (
                  <option key={v} value={v}>
                    {v}행씩
                  </option>
                ))}
              </select>
              <IconBtn
                aria-label="이전 페이지"
                title={shortcut("이전 페이지 (⌥PageUp)")}
                disabled={useCursor ? pages.length <= 1 : !offset}
                onClick={() => stepPage(false)}
              >
                <ChevronLeft />
              </IconBtn>
              <PageRange
                offset={pageOffset}
                count={count}
                current={pageOffset + (sel?.row ?? 0)}
                total={redisSize ?? total?.value}
                list={list}
                jump={
                  active && !useCursor && view === "grid" && count && !priorPage
                    ? jumpToRow
                    : undefined
                }
                resume={() => setResumeFocus("grid")}
              />
              <IconBtn
                aria-label="다음 페이지"
                title={shortcut("다음 페이지 (⌥PageDown)")}
                disabled={!hasNextPage}
                onClick={() => stepPage(true)}
              >
                <ChevronRight />
              </IconBtn>
            </>
          )}
        </div>
      )}
      {preview && lastRun && (
        <Modal title="결과를 만든 명령" close={() => setPreview(false)} wide>
          <section className="modalbody">
            <p>
              {p.name} · {t.database} · 최대 {lastRun.limit}행
            </p>
            <QueryPreview engine={p.engine} text={lastRun.query} />
          </section>
          <footer>
            <button onClick={() => copy(lastRun.query, notify)}>
              <Copy size={14} />
              명령 복사
            </button>
            <button
              className="primary"
              onClick={() => {
                setPreview(false);
                props.openConsole(t, lastRun.query, lastRun.limit);
              }}
            >
              새 콘솔에서 열기
            </button>
          </footer>
        </Modal>
      )}
      {active && confirm && (
        <Confirm
          title="명령 실행 확인"
          body={
            <>
              <p>
                <strong>
                  {p.name} / {t.database}
                </strong>
                에서 아래 명령을 실행합니다. 데이터를 변경하거나 삭제할 수
                있습니다.
              </p>
              <QueryPreview engine={p.engine} text={confirm.query} />
            </>
          }
          onOk={() => {
            submit(confirm, true);
            setConfirm(undefined);
          }}
          onCancel={() => setConfirm(undefined)}
        />
      )}
      {saving && (
        <SaveQuery
          profile={p}
          tab={t}
          saved={props.saved}
          query={text}
          limit={limit}
          copy={saving === "copy"}
          close={() => setSaving(undefined)}
          save={(item) => {
            if (!props.bookmark(item)) return false;
            markSaved();
            return true;
          }}
        />
      )}
      {group && view === "chart" && out && (
        <ChartRows
          group={group}
          model={chartModel()}
          data={data}
          documents={isMongo ? out.documents : undefined}
          name={t.title}
          profile={p}
          thousands={thousands}
          stale={stale}
          pendingFilter={editingObject && pendingFilter}
          busy={props.busy}
          notify={notify}
          close={() => setGroup(undefined)}
          open={(target) => {
            setGroup(undefined);
            changeView("grid");
            setSel(target);
            setInspect(true);
            setResumeFocus("grid");
          }}
        />
      )}
      {exporting && out && (
        <ExportDialog
          engine={p.engine}
          total={editingObject ? total?.value : undefined}
          onCountChanged={() => setTotal(undefined)}
          pendingFilter={editingObject && pendingFilter}
          name={
            batch?.extraResults?.length
              ? t.title + "-" + (resultIndex + 1)
              : t.title
          }
          id={p.id}
          data={data}
          documents={isMongo && !describe ? out.documents : undefined}
          chart={view === "chart" ? chartModel() : undefined}
          selection={view === "grid" || describe ? sel : undefined}
          stale={stale}
          request={
            editingObject
              ? {
                  action: "browse",
                  database: t.database,
                  schema: object.schema,
                  object: object.name,
                  filter,
                  sort,
                  desc,
                }
              : !object &&
                  !stale &&
                  !batch?.extraResults?.length &&
                  lastRun &&
                  !lastRun.confirmed &&
                  canExportCommand(p.engine, lastRun.query)
                ? {
                    action: "execute",
                    database: t.database,
                    query: lastRun.query,
                  }
                : undefined
          }
          close={() => setExporting(false)}
          busy={props.busy}
          notify={notify}
        />
      )}
    </section>
  );
}
function KeyDisplay({ message }: { message: string }) {
  return (
    <>
      <Timer size={14} />
      <span>{message}</span>
      <span className="spacer" />
    </>
  );
}

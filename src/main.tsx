import { useWindowControl } from "./control";
import { shortcut, platform, credentialStore } from "./platform";
import { setTheme as setAppTheme } from "@tauri-apps/api/app";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { McpDialog, McpIcon } from "./McpDialog";
import { version } from "../package.json";
import { useUpdates, UpdateDialog } from "./Updates";
import { ConsoleTarget, Switcher, type ConsoleSource } from "./Switcher";
import { SnippetList } from "./SnippetList";
import { currentSnapshot } from "./queryHistory";
import type { TextHit } from "./SearchPreview";
import type { Snapshot } from "./rowSnapshot";
import { memberKey } from "./sections";
import {
  closableTabs,
  moveTab,
  togglePin,
  type CloseRange,
} from "./tabActions";
import { SidebarResize } from "./SidebarResize";
import { Titlebar } from "./Titlebar";
import { DemoGuide, Welcome } from "./Welcome";
import { createRoot } from "react-dom/client";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type SyntheticEvent,
} from "react";
import {
  Database,
  GitCompareArrows,
  History,
  Bookmark,
  SquareTerminal,
  CopyPlus,
  Settings2,
  CircleArrowDown,
  X,
  Plus,
  LockKeyhole,
  CircleHelp,
  Info,
  RotateCcw,
  PanelLeft,
  Search,
  PlusCircle,
  Plug,
  Moon,
  Sun,
  Server,
  Check,
  Boxes,
} from "lucide-react";
import {
  uid,
  api,
  defaultQuery,
  objectKey,
  initialProfile,
  load,
  save,
  redis,
  equality,
  type Doc,
  type Profile,
  type ConsoleDraft,
  type Target,
  type Tab,
  type BrowseSettings,
  type Edit,
  type Snippet,
  type DbObject,
} from "./core";
import { IconBtn, Modal, Confirm, Brand, Spinner, ErrorBox } from "./ui";
import { Explorer, useExplorerCatalog } from "./Explorer";
import { useSections } from "./useSections";
import { Connection } from "./Connection";
import { EditDialog } from "./EditDialog";
import "./themes.css";
import "./styles.css";
import "./workbench.css";
import "./switcher.css";
import "./shell.css";
import "./motion.css";

type Panel = "tree" | "saved" | "history";

// Load the query languages and grid when there is a workspace to show.
// Managing connections or configuring MCP needs only the shell.
const Workspace = lazy(async () => ({
  default: (await import("./Workspace")).Workspace,
}));

// WebKit doesn't focus a button on click. Give the native dialog a return
// target even when the user opens a guide with a mouse and closes it with Esc.
const openDialog =
  (show: (open: boolean) => void) => (event: MouseEvent<HTMLButtonElement>) => {
    event.currentTarget.focus({ preventScroll: true });
    show(true);
  };

const tabFor = (t: Target): Tab => ({
  id: t.id,
  database: t.database,
  object: t.object,
  title: t.object!.name,
  uid: uid(),
});
function App() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const metadata = useExplorerCatalog(profiles);
  const [ready, setReady] = useState(false);
  const updates = useUpdates(ready);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState<Panel>("tree");
  const [treeSearch, requestTreeSearch] = useState<{
    seq: number;
    text?: string;
  }>({ seq: 0 });
  const [lookupTab, setLookupTab] = useState<string>();
  const [collapsed, setCollapsed] = useState(false);
  const [width, setWidth] = useState(() => load("sidewidth", 272));
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    document.documentElement.dataset.theme === "dark" ? "dark" : "light",
  );
  const [translucent, setTranslucent] = useState(() =>
    load("shellTranslucent", true),
  );
  const [reduced, setReduced] = useState(() => load("reduceMotion", false));
  const [closed, setClosed] = useState<Tab[]>([]);
  const [pageSize, setPageSize] = useState(() => load("pageSize", 100));
  const [autoAssist, setAutoAssist] = useState(() => load("autoAssist", true));
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [baseRow, setBaseRow] = useState<Snapshot>();
  const [discard, setDiscard] = useState<Tab>();
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const [active, setActive] = useState("");
  const [focus, setFocus] = useState<Target>();
  const [paused, setPaused] = useState<Target>();
  const [connection, setConnection] = useState<Profile>();
  const [addingTo, setAddingTo] = useState("");
  const [edit, setEdit] = useState<Edit>();
  const editOrigin = useRef<HTMLElement | null>(null);
  function openEdit(next: Edit) {
    const active = document.activeElement;
    editOrigin.current = active instanceof HTMLElement ? active : null;
    setEdit(next);
  }
  useLayoutEffect(() => {
    if (edit) return;
    // Closing the discard prompt and the editor together bypasses native focus restoration.
    const origin = editOrigin.current;
    editOrigin.current = null;
    if (origin?.isConnected && document.activeElement === document.body)
      origin.focus({ preventScroll: true });
  }, [edit]);
  // An editor can change on every keystroke. Snapshot unsaved text only
  // when opening the switcher, never in persistent or closed-tab state.
  const drafts = useRef(new Map<string, ConsoleDraft>());
  const [switching, setSwitching] =
    useState<ReadonlyMap<string, ConsoleDraft>>();
  const [queryJump, setQueryJump] = useState<{ uid: string; hit: TextHit }>();
  const copyCommand = useRef<() => void>(null);
  const [copySource, setCopySource] = useState<ConsoleSource>();
  function showSwitcher() {
    setSwitching(new Map(drafts.current));
  }
  const [mcp, setMcp] = useState(false);
  const [settings, setSettings] = useState(false);
  const hasDrafts = Object.values(dirty).some(Boolean);
  const hasJobs = Object.values(busy).some(Boolean);
  const [demoGuide, setDemoGuide] = useState(false);
  const [help, setHelp] = useState(false);
  const [revisions, setRevisions] = useState(() => new Map<string, number>());
  function refreshCatalog(id: string, database?: string) {
    const key = memberKey({ id, database });
    setRevisions((prev) => new Map(prev).set(key, (prev.get(key) ?? 0) + 1));
  }
  const [refresh, setRefresh] = useState<{
    key: string;
    seq: number;
    insertedIn?: string;
    reselectIn?: string;
  }>({
    key: "",
    seq: 0,
  });
  const [history, setHistory] = useState<Snippet[]>([]);
  const [saved, setSaved] = useState<Snippet[]>(() =>
    load<Snippet[]>("saved", []).map((s) => ({
      ...s,
      bookmarkId: s.bookmarkId || uid(),
    })),
  );
  type Reveal = { uid: string; filter: string; label: string };
  const [toast, setToast] = useState<{
    text: string;
    reveal?: Reveal;
    copied?: number;
  }>();
  const copySequence = useRef(0);
  const timer = useRef<number>(0);
  const count = useRef(0);
  const tab = tabs.find((t) => t.uid === active);
  const profile = (id?: string) => profiles.find((p) => p.id === id);
  const p = profile(tab?.id);
  const notify = useCallback((text: string, action?: Reveal | "copied") => {
    const reveal = action === "copied" ? undefined : action;
    const copied = action === "copied" ? ++copySequence.current : undefined;
    setToast({ text, reveal, copied });
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(
      function expire() {
        if (
          reveal &&
          document.querySelector(".toast:is(:hover,:focus-within)")
        ) {
          timer.current = window.setTimeout(expire, 2000);
        } else setToast(undefined);
      },
      reveal ? 10000 : copied ? 1800 : 3600,
    );
  }, []);
  const groups = useSections(profiles, notify);
  function select(t: Tab, hit?: TextHit) {
    setQueryJump(hit ? { uid: t.uid, hit } : undefined);
    setActive(t.uid);
    setFocus(t);
    setPaused(undefined);
  }
  // WebKit does not always focus a button on pointer down. Either input
  // method can return the console target from the explorer to the workspace.
  function resumeWorkspace(event: SyntheticEvent) {
    if (
      tab &&
      focus !== tab &&
      (event.target as Element).closest(".workspace:not([hidden])")
    )
      setFocus(tab);
  }
  function open(t: Target, browse?: BrowseSettings, independent = !!browse) {
    const old =
      !independent &&
      tabs.find(
        (a) => a.object && !a.independent && objectKey(a) === objectKey(t),
      );
    if (old) {
      select(old);
      return old.uid;
    }
    const item = { ...tabFor(t), browse, independent };
    setTabs((prev) => [...prev, item]);
    select(item);
    return item.uid;
  }
  function browseObject(target: Target) {
    setLookupTab(open(target));
  }
  function openConsole(
    target: Target | undefined = focus ?? tab,
    query?: string,
    limit?: number,
    {
      snippet,
      title,
      hit,
      copyOf,
    }: {
      snippet?: Snippet;
      title?: string;
      hit?: TextHit;
      copyOf?: string;
    } = {},
  ) {
    if (snippet?.bookmarkId) {
      const existing = tabs.find((a) => a.bookmarkId === snippet.bookmarkId);
      if (existing) {
        select(existing, hit);
        return;
      }
    }
    const c = profile(target?.id) ?? profiles[0];
    if (!c) {
      setConnection(initialProfile());
      return;
    }
    const item: Tab = {
      uid: uid(),
      id: c.id,
      database: target?.id === c.id ? target.database : c.database,
      title:
        title ??
        (snippet?.bookmarkId ? snippet.label : "콘솔 " + ++count.current),
      priorIssue: snippet?.issue,
      bookmarkId: snippet?.bookmarkId,
      copyOf,
      limit,
      text: query ?? defaultQuery(c, target?.object),
    };
    setTabs((prev) => [...prev, item]);
    select(item, hit);
  }
  function consoleTitle(target: Target, title: string, copy = false) {
    const used = new Set(
      tabs
        .filter(
          (t) =>
            !t.object && t.id === target.id && t.database === target.database,
        )
        .map((t) => t.title),
    );
    if (!copy && !used.has(title)) return title;
    const base = title + " · 사본";
    let label = base;
    for (let n = 2; used.has(label); n++) label = base + " " + n;
    return label;
  }
  function openSnippet(s: Snippet, hit?: TextHit) {
    if (!profile(s.id)) return;
    const original =
      s.bookmarkId && tabs.find((t) => t.bookmarkId === s.bookmarkId);
    // Opening a stored version must use its own query AND limit. Keep a
    // modified original and any edited copy intact.
    if (original && dirty[original.uid]) {
      const copy = currentSnapshot(tabs, s, dirty);
      if (copy) return select(copy, hit);
      return openConsole(s, s.query, s.limit, {
        title: consoleTitle(s, s.label, true),
        copyOf: s.bookmarkId,
        hit,
      });
    }
    openConsole(s, s.query, s.limit, { snippet: s, hit });
  }
  function searchTree(text?: string) {
    setPanel("tree");
    setCollapsed(false);
    requestTreeSearch(({ seq }) => ({ seq: seq + 1, text }));
  }
  function reopen() {
    const [item, ...rest] = closed;
    if (!item) return;
    setClosed(rest);
    if (!profile(item.id)) return;
    if (item.object) return open(item, item.browse, !!item.independent);
    const bookmark = saved.find(
      (s) => item.bookmarkId && s.bookmarkId === item.bookmarkId,
    );
    if (bookmark) return openSnippet(bookmark);
    const restored = { ...item, uid: uid(), pinned: false };
    setTabs((prev) => [...prev, restored]);
    select(restored);
  }
  function closeMany(t: Tab, range: CloseRange) {
    const items = closableTabs(tabs, t, range, dirty, busy);
    if (!items.length) return;
    removeTabs((item) => items.includes(item), true);
    if (tab && items.includes(tab)) select(t);
    notify(
      items.length +
        "개 탭을 닫았습니다. " +
        shortcut("⇧ ⌘ T") +
        "로 다시 열기",
    );
  }
  function removeTabs(by: (t: Tab) => boolean, remember = false) {
    // Keep only tab descriptors in memory. Discarded drafts and running requests are never replayed.
    if (remember) {
      const closing = tabs.filter(by).reverse();
      setClosed((prev) => [...closing, ...prev].slice(0, 10));
    } else setClosed((prev) => prev.filter((item) => !by(item)));
    const remaining = tabs.filter((t) => !by(t));
    if (baseRow && !remaining.some((t) => t.uid === baseRow.tab))
      setBaseRow(undefined);
    for (const t of tabs) if (by(t)) drafts.current.delete(t.uid);
    if (tab && by(tab)) {
      const next = remaining[Math.min(remaining.length - 1, tabs.indexOf(tab))];
      if (next) select(next);
      else {
        setActive("");
        setFocus(undefined);
      }
    }
    setTabs(remaining);
    setBusy((prev) =>
      Object.fromEntries(
        remaining.filter((t) => prev[t.uid]).map((t) => [t.uid, true]),
      ),
    );
    setDirty(
      Object.fromEntries(
        remaining.filter((t) => dirty[t.uid]).map((t) => [t.uid, true]),
      ),
    );
  }
  function closeTab(t: Tab) {
    if (dirty[t.uid] || busy[t.uid]) setDiscard(t);
    else removeTabs((a) => a.uid === t.uid, true);
  }
  function switchPanel(next: Panel) {
    setCollapsed(panel === next ? !collapsed : false);
    setPanel(next);
  }
  function demo() {
    setSettings(false);
    setError("");
    api
      .demos()
      .then((list) => {
        setProfiles(list);
        setPanel("tree");
        setCollapsed(false);
        open({
          id: "demo-13306",
          database: "quarry_demo",
          object: { name: "orders", schema: "", kind: "table" },
        });
      })
      .catch((e) => setError(String(e)));
  }
  useEffect(() => {
    api
      .startup()
      .then(([list, autoDemo]) => {
        setProfiles(list);
        const last = load<(Target & { filtered?: boolean }) | null>(
          "last",
          null,
        );
        const known =
          last?.object &&
          last.id.startsWith("demo-") &&
          list.some((p) => p.id === last.id);
        if (known && last.filtered) {
          setPaused({
            id: last.id,
            database: last.database,
            object: last.object,
          });
        } else if (autoDemo)
          open({
            id: "demo-13306",
            database: "quarry_demo",
            object: { name: "orders", schema: "", kind: "table" },
          });
        else if (known) open(last);
      })
      .catch((e) => setError(String(e)))
      .finally(() => setReady(true));
  }, []);
  useEffect(() => {
    if (!isTauri()) return;
    // Include edit dialogs and pending console operations without persisting any text.
    let pending: Element | null = null;
    function sync() {
      const prev = pending;
      pending = document.querySelector('[data-unsaved="true"]');
      const value = !!pending;
      if (!!prev === value) return;
      void invoke("set_unsaved", { value }).catch((e) =>
        console.warn("종료 확인 설정 실패", e),
      );
    }
    const shell = document.querySelector(".shell");
    const observer = new MutationObserver((changes) => {
      if (
        // Closing a nested dialog removes its form in one mutation on the
        // parent. The form never gets a final data-unsaved=false attribute.
        (pending && !pending.isConnected) ||
        changes.some(
          (c) =>
            c.type === "attributes" ||
            c.target === shell ||
            (c.target as Element).closest?.("dialog"),
        )
      )
        sync();
    });
    observer.observe(document.getElementById("root")!, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["data-unsaved"],
    });
    sync();
    return () => observer.disconnect();
  }, []);
  useLayoutEffect(() => {
    document.documentElement.dataset.motion = reduced ? "reduced" : "system";
    save("reduceMotion", reduced);
  }, [reduced]);
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
    save("theme", theme);
    // Match the native title bar and system dialogs to the workspace.
    void setAppTheme(theme).catch((err) =>
      console.warn("창 테마 적용 실패", err),
    );
  }, [theme]);
  const filtered = !!tab?.browse?.filter;
  useEffect(() => {
    if (tab?.object)
      save(
        "last",
        tab.id.startsWith("demo-")
          ? { id: tab.id, database: tab.database, object: tab.object, filtered }
          : null,
      );
    else if (ready && !paused && !tabs.some((t) => t.object))
      save("last", null);
  }, [active, ready, tabs.length, filtered, paused]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (document.querySelector("dialog[open], .tab-menu")) return;
      if (
        e.defaultPrevented ||
        e.isComposing ||
        (!e.metaKey && !e.ctrlKey) ||
        e.altKey
      )
        return;
      const k = e.key.toLowerCase();
      if (k === "tab" && e.ctrlKey && tabs.length) {
        e.preventDefault();
        select(
          tabs[
            (tabs.findIndex((a) => a.uid === active) +
              tabs.length +
              (e.shiftKey ? -1 : 1)) %
              tabs.length
          ],
        );
        return;
      }
      if (e.shiftKey && k === "t") {
        e.preventDefault();
        reopen();
        return;
      }
      if (e.shiftKey) return;
      if (/^[1-9]$/.test(k) && tabs[Number(k) - 1]) {
        e.preventDefault();
        select(tabs[Number(k) - 1]);
        return;
      }
      if (["k", "t", "b", "w", ",", "n", "p"].includes(k)) {
        e.preventDefault();
        if (k === "p") showSwitcher();
        if (k === "k") searchTree();
        if (k === "t") openConsole();
        if (k === "b") setCollapsed(!collapsed);
        if (k === "w" && tab) closeTab(tab);
        if (k === ",") setSettings(true);
        if (k === "n") setConnection(initialProfile());
      }
    }
    window.addEventListener("keydown", keys);
    return () => window.removeEventListener("keydown", keys);
  });
  function storeSnippets(
    list: Snippet[],
    restore?: ReadonlyMap<string, string>,
  ) {
    if (save("saved", list)) {
      setSaved(list);
      setClosed((prev) =>
        prev.filter(
          (t) =>
            !t.bookmarkId || list.some((s) => s.bookmarkId === t.bookmarkId),
        ),
      );
      const ids = new Set(list.map((s) => s.bookmarkId));
      setTabs((prev) =>
        prev.map((t) => {
          if (t.bookmarkId && !ids.has(t.bookmarkId))
            return { ...t, bookmarkId: undefined };
          const restored = restore?.get(t.uid);
          return !t.bookmarkId && restored && ids.has(restored)
            ? { ...t, bookmarkId: restored }
            : t;
        }),
      );
      return true;
    }
    notify("저장 공간을 확인하세요.");
    return false;
  }
  function onSaved(c: Profile, sectionId: string) {
    setConnection(undefined);
    setAddingTo("");
    const exists = profile(c.id);
    setProfiles(
      exists ? profiles.map((a) => (a.id === c.id ? c : a)) : [...profiles, c],
    );
    const changedTarget =
      !!exists &&
      (c.host !== exists.host ||
        c.port !== exists.port ||
        c.engine !== exists.engine ||
        c.username !== exists.username ||
        c.authSource !== exists.authSource ||
        c.tls !== exists.tls ||
        c.trustCert !== exists.trustCert ||
        c.database !== exists.database);
    if (changedTarget) removeTabs((a) => a.id === c.id);
    setFocus({ id: c.id, database: c.database });
    setCollapsed(false);
    setPanel("tree");
    notify("연결을 저장했습니다.");
    groups.saved(c.id, sectionId, changedTarget);
  }
  function edited(obj: DbObject, insertedKey?: Doc) {
    if (!edit) return;
    const t = {
      id: edit.target.id,
      database: edit.target.database,
      object: obj,
    };
    const key = objectKey(t);
    setEdit(undefined);
    let insertedIn = edit.mode === "insert" ? tab?.uid : undefined;
    const engine = profile(t.id)!.engine;
    const entries = Object.entries(insertedKey ?? {});
    const filter =
      entries.length === 1 && entries[0][1] != null
        ? equality(
            engine,
            entries[0][0],
            entries[0][1],
            edit.columns.find((c) => c.name === entries[0][0])?.kind,
          )
        : null;
    if (edit.mode === "insert" && !redis(engine)) {
      const mongo = engine === "mongodb";
      notify(
        mongo ? "문서를 추가했습니다." : "행을 추가했습니다.",
        filter && filter.length <= 3000 && tab && objectKey(tab) === key
          ? {
              uid: tab.uid,
              filter,
              label: mongo ? "새 문서 보기" : "새 행 보기",
            }
          : undefined,
      );
    } else notify("변경 사항을 적용했습니다.");
    if (redis(engine)) {
      // Value, member and TTL edits leave the set of keys unchanged.
      if (edit.mode === "insert" || edit.mode === "delete")
        refreshCatalog(t.id, t.database);
      if (edit.mode === "delete") {
        removeTabs((a) => objectKey(a) === key);
        return;
      }
      if (edit.mode === "insert") insertedIn = open(t);
    }
    setRefresh((prev) => ({ key, seq: prev.seq + 1, insertedIn }));
  }
  const control = useWindowControl({
    profiles,
    tabs,
    tab,
    dirty,
    busy,
    select,
    closeTab,
    open,
    openConsole,
  });
  return (
    <div
      className="shell"
      data-platform={platform}
      data-collapsed={collapsed}
      data-translucent={translucent}
      style={
        {
          "--side-expanded": `min(40vw, ${width}px)`,
          "--sidebar-size": collapsed ? "0px" : "var(--side-expanded)",
        } as React.CSSProperties
      }
      data-unsaved={hasDrafts || hasJobs}
    >
      <Titlebar
        tabs={tabs}
        active={active}
        profile={profile}
        busy={busy}
        dirty={dirty}
        select={select}
        closeTab={closeTab}
        openConsole={openConsole}
        actions={{
          pin: (t) => setTabs((prev) => togglePin(prev, t)),
          compare: (t) => open(t, t.browse, true),
          move: (t, to) => setTabs((prev) => moveTab(prev, t, to)),
          closeMany,
          reopen,
          canReopen: !!closed.length,
        }}
        toggleSidebar={() => setCollapsed(!collapsed)}
        openSwitcher={showSwitcher}
      />
      <nav className="rail">
        {(
          [
            ["tree", Database, "데이터 소스"],
            ["saved", Bookmark, "저장한 쿼리"],
            ["history", History, "실행 기록"],
          ] as const
        ).map(([key, Icon, text]) => (
          <IconBtn
            key={key}
            title={text}
            aria-pressed={panel === key && !collapsed}
            className={panel === key && !collapsed ? "on" : ""}
            onClick={() => switchPanel(key)}
          >
            <Icon />
          </IconBtn>
        ))}
        <div className="rule" />
        <IconBtn title={shortcut("새 콘솔 (⌘T)")} onClick={() => openConsole()}>
          <SquareTerminal />
        </IconBtn>
        <div className="spacer" />
        {updates.offer && (
          <IconBtn
            title={"Quarry " + updates.offer.version + " 업데이트"}
            className="update-ready"
            onClick={openDialog(updates.open)}
          >
            <CircleArrowDown />
          </IconBtn>
        )}
        <IconBtn
          title={theme === "dark" ? "라이트 테마로 전환" : "다크 테마로 전환"}
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
        >
          {theme === "dark" ? <Sun /> : <Moon />}
        </IconBtn>
        <IconBtn
          title="MCP 연결 가이드"
          className={mcp ? "on" : ""}
          onClick={openDialog(setMcp)}
        >
          <McpIcon />
        </IconBtn>
        <IconBtn title="사용 가이드" onClick={openDialog(setHelp)}>
          <CircleHelp />
        </IconBtn>
        <IconBtn title="환경 설정" onClick={openDialog(setSettings)}>
          <Settings2 />
        </IconBtn>
      </nav>
      <aside className="sidebar" inert={collapsed}>
        <div className="side-inner" hidden={panel !== "tree"}>
          <Explorer
            searchRequest={treeSearch.seq}
            searchText={treeSearch.text}
            profiles={profiles}
            groups={groups}
            notify={notify}
            metadata={metadata}
            select={setFocus}
            active={tab}
            expand={focus?.id ?? ""}
            open={open}
            console={openConsole}
            configure={setConnection}
            add={(section = "") => {
              setAddingTo(section);
              setConnection(initialProfile());
            }}
            revisions={revisions}
            addKey={(target) =>
              openEdit({ target, mode: "insert", columns: [] })
            }
          />
          <button
            className="add-source"
            onClick={() => setConnection(initialProfile())}
          >
            <Plus size={15} />
            연결 추가<kbd>{shortcut("⌘ N")}</kbd>
          </button>
        </div>
        {panel !== "tree" && (
          <SnippetList
            key={panel}
            tabs={tabs}
            dirty={dirty}
            history={panel === "history"}
            entries={panel === "history" ? history : saved}
            profile={profile}
            open={openSnippet}
            notify={notify}
            update={
              panel === "history"
                ? (list) => {
                    setHistory(list);
                    if (!list.length)
                      setClosed((prev) =>
                        prev.filter((t) => t.object || t.bookmarkId),
                      );
                    return true;
                  }
                : storeSnippets
            }
          />
        )}
        <SidebarResize width={width} setWidth={setWidth} />
      </aside>
      <main
        onFocusCapture={resumeWorkspace}
        onPointerDownCapture={resumeWorkspace}
      >
        <ErrorBox error={error} />
        {!ready ? (
          <div className="center">
            <Spinner />
          </div>
        ) : (
          !tab && (
            <Welcome
              profiles={profiles}
              paused={paused}
              resume={open}
              console={openConsole}
              connect={(engine) => setConnection(initialProfile(engine))}
              demo={demo}
              prepareDemo={openDialog(setDemoGuide)}
              help={openDialog(setHelp)}
              browse={() => searchTree()}
            />
          )
        )}
        <Suspense
          fallback={
            <div className="center">
              <Spinner />
            </div>
          }
        >
          {tabs.map((t) => {
            const c = profile(t.id);
            if (!c) return null;
            return (
              <Workspace
                key={t.uid}
                baseRow={baseRow}
                setBaseRow={setBaseRow}
                t={t}
                p={c}
                active={active === t.uid}
                focusOnLoad={lookupTab === t.uid}
                queryHit={queryJump?.uid === t.uid ? queryJump.hit : undefined}
                theme={theme}
                autoAssist={autoAssist}
                objects={metadata.catalog.get(c)?.objects.get(t.database)}
                pageSize={t.browse?.limit ?? t.limit ?? pageSize}
                revision={refresh.key === objectKey(t) ? refresh.seq : 0}
                insertedHere={refresh.insertedIn === t.uid}
                reselectHere={refresh.reselectIn === t.uid}
                edit={openEdit}
                notify={notify}
                openConsole={openConsole}
                openRelated={open}
                browseObject={browseObject}
                rememberBrowse={(browse) =>
                  setTabs((prev) =>
                    prev.map((item) =>
                      item.uid === t.uid ? { ...item, browse } : item,
                    ),
                  )
                }
                configure={() => setConnection(c)}
                copyCommand={
                  t.uid === active && !t.object ? copyCommand : undefined
                }
                copyConsole={(query, limit, selection) =>
                  setCopySource({ tab: t, profile: c, query, limit, selection })
                }
                record={(s) => setHistory((prev) => [s, ...prev].slice(0, 100))}
                busy={(v) => setBusy((prev) => ({ ...prev, [t.uid]: v }))}
                draft={(value) => {
                  if (value === undefined) drafts.current.delete(t.uid);
                  else drafts.current.set(t.uid, value);
                  const v = value !== undefined;
                  setDirty((prev) =>
                    prev[t.uid] === v ? prev : { ...prev, [t.uid]: v },
                  );
                }}
                saved={saved}
                bookmark={(s) => {
                  const bookmarkId = s.bookmarkId ?? uid();
                  const ok = storeSnippets([
                    { ...s, bookmarkId },
                    ...saved.filter((a) => a.bookmarkId !== bookmarkId),
                  ]);
                  if (!ok) return false;
                  setTabs((prev) =>
                    prev.map((a) =>
                      a.uid === t.uid
                        ? {
                            ...a,
                            title: s.label,
                            priorIssue: undefined,
                            copyOf: undefined,
                            bookmarkId,
                            text: s.query,
                            limit: s.limit,
                          }
                        : a,
                    ),
                  );
                  notify("‘" + s.label + "’ 쿼리를 저장했습니다.");
                  setPanel("saved");
                  setCollapsed(false);
                  return ok;
                }}
                refreshTree={() => refreshCatalog(t.id)}
              />
            );
          })}
        </Suspense>
        <div className="statusbar">
          {p ? (
            <>
              <Brand engine={p.engine} size={15} />
              <strong>{p.name}</strong>
              <span className="ell">
                {p.host}:{p.port}
              </span>
              <i className="sep" />
              <Database size={12} />
              <span className="ell" title={tab?.database}>
                {tab?.database || "기본 DB"}
              </span>
            </>
          ) : (
            <>
              <Server size={13} />
              {profiles.length}개 연결
            </>
          )}
          <span className="spacer" />
          {baseRow && (
            <button
              className="plain pinned-row"
              aria-label="비교 기준 해제"
              title={
                baseRow.connection +
                " › " +
                baseRow.database +
                " › " +
                baseRow.title +
                " · " +
                baseRow.number +
                shortcut("행\n다른 행에서 ⇧↵로 비교 · 클릭하여 기준 해제")
              }
              onMouseDown={(e) => e.preventDefault()}
              onClick={(e) => {
                if (e.currentTarget === document.activeElement)
                  document
                    .querySelector<HTMLElement>(
                      ".workspace:not([hidden]) .grid",
                    )
                    ?.focus({ preventScroll: true });
                setBaseRow(undefined);
              }}
            >
              <GitCompareArrows size={13} />
              <span className="ell" role="status">
                기준 · {baseRow.connection} · {baseRow.number}행
              </span>
              <X size={12} />
            </button>
          )}
          {toast?.copied && (
            <span key={toast.copied} role="status" className="copy-receipt">
              <Check size={13} aria-hidden />
              {toast.text}
            </span>
          )}
          {p && (
            <button className="plain" onClick={() => setConnection(p)}>
              {p.readOnly ? <LockKeyhole size={12} /> : <Settings2 size={12} />}
              {p.readOnly ? "읽기 전용" : "읽기 / 쓰기"}
            </button>
          )}
          <i className="sep" />
          <button
            className="plain tab-count"
            title={shortcut("빠른 전환 (⌘P)")}
            onClick={showSwitcher}
          >
            {tabs.length}개 탭
          </button>
        </div>
      </main>
      {toast &&
        !toast.copied &&
        (!toast.reveal || toast.reveal.uid === active) && (
          <div role="status" className="toast">
            <Info size={15} />
            {toast.text}
            {toast.reveal && tab && (
              <button
                className="plain"
                title="저장된 키로 새 탭에서 조회"
                onClick={() => {
                  if (!toast.reveal) return;
                  setToast(undefined);
                  open(
                    { id: tab.id, database: tab.database, object: tab.object },
                    { filter: toast.reveal.filter },
                  );
                }}
              >
                {toast.reveal.label}
              </button>
            )}
            <IconBtn title="알림 닫기" onClick={() => setToast(undefined)}>
              <X />
            </IconBtn>
          </div>
        )}
      {discard && (
        <Confirm
          title="탭 닫기"
          body={
            (busy[discard.uid]
              ? "명령을 실행하고 있습니다. 탭을 닫아도 서버 작업이 계속될 수 있습니다. "
              : "") +
            (dirty[discard.uid]
              ? discard.title +
                "에 저장하지 않은 변경이 있습니다. 변경을 버리고 닫을까요?"
              : "응답 대기를 중단하고 닫을까요?")
          }
          action={
            dirty[discard.uid] ? "저장하지 않고 닫기" : "대기 취소 후 닫기"
          }
          onCancel={() => setDiscard(undefined)}
          onOk={() => {
            removeTabs((a) => a.uid === discard.uid);
            setDiscard(undefined);
          }}
        />
      )}
      {connection && (
        <Connection
          hasDrafts={tabs.some(
            (t) => t.id === connection.id && (dirty[t.uid] || busy[t.uid]),
          )}
          initial={connection}
          sections={groups.sections}
          sectionId={groups.owner.get(connection.id)?.id ?? addingTo}
          close={() => {
            setAddingTo("");
            setConnection(undefined);
          }}
          saved={onSaved}
          removed={(id) => {
            groups.forget(id);
            removeTabs((t) => t.id === id);
            setProfiles(profiles.filter((p) => p.id !== id));
            setConnection(undefined);
            storeSnippets(saved.filter((s) => s.id !== id));
            setHistory(history.filter((s) => s.id !== id));
            if (focus?.id === id) setFocus(undefined);
          }}
        />
      )}
      {edit && (
        <EditDialog
          p={profile(edit.target.id)!}
          edit={edit}
          close={(reason) => {
            setEdit(undefined);
            if (reason === "converged")
              notify("이미 같은 값이 저장되어 있습니다.");
            if (reason)
              setRefresh((prev) => ({
                key: objectKey(edit.target),
                seq: prev.seq + 1,
                reselectIn:
                  reason === "stale" &&
                  edit.target.object?.kind === "list" &&
                  edit.row
                    ? tab?.uid
                    : undefined,
              }));
          }}
          done={edited}
        />
      )}
      {copySource && (
        <ConsoleTarget
          source={copySource}
          profiles={profiles}
          folders={groups.sections}
          catalog={metadata.catalog}
          close={() => setCopySource(undefined)}
          open={(target, text, limit, title) => {
            openConsole(target, text, limit, {
              title: consoleTitle(target, title),
            });
          }}
        />
      )}
      {switching && (
        <Switcher
          tabs={tabs}
          drafts={switching}
          profiles={profiles}
          catalog={metadata.catalog}
          browse={browseObject}
          console={openConsole}
          searchTree={searchTree}
          folders={groups.sections}
          active={active}
          dirty={dirty}
          saved={saved}
          select={select}
          open={openSnippet}
          profile={profile}
          close={() => setSwitching(undefined)}
          actions={[
            {
              icon: Search,
              title: "데이터 소스에서 찾기",
              shortcut: "⌘ K",
              run: searchTree,
            },
            ...(closed.length
              ? [
                  {
                    icon: RotateCcw,
                    title: "닫은 탭 다시 열기",
                    shortcut: "⇧ ⌘ T",
                    run: reopen,
                  },
                ]
              : []),
            {
              icon: SquareTerminal,
              title: "새 콘솔",
              shortcut: "⌘ T",
              run: () => openConsole(),
            },
            ...(tab &&
            !tab.object &&
            (switching.get(tab.uid)?.text ?? tab.text)?.trim()
              ? [
                  {
                    icon: CopyPlus,
                    title: "다른 연결에서 열기",
                    shortcut: "",
                    run: () => copyCommand.current?.(),
                  },
                ]
              : []),
            {
              icon: PlusCircle,
              title: "새 연결",
              shortcut: "⌘ N",
              run: () => setConnection(initialProfile()),
            },
            {
              icon: History,
              title: "실행 기록",
              shortcut: "",
              run: () => {
                setPanel("history");
                setCollapsed(false);
              },
            },
            {
              icon: PanelLeft,
              title: "사이드바 표시 전환",
              shortcut: "⌘ B",
              run: () => setCollapsed(!collapsed),
            },
            {
              icon: theme === "dark" ? Sun : Moon,
              title:
                theme === "dark"
                  ? "라이트 테마 · Light Modern 2026"
                  : "다크 테마 · Dark Modern 2026",
              shortcut: "",
              run: () => setTheme(theme === "dark" ? "light" : "dark"),
            },
            {
              icon: Settings2,
              title: "환경 설정",
              shortcut: "⌘ ,",
              run: () => setSettings(true),
            },
            {
              icon: CircleArrowDown,
              title: "업데이트 확인",
              shortcut: "",
              run: updates.open,
            },
            {
              icon: Plug,
              title: "MCP 연결 가이드",
              shortcut: "",
              run: () => setMcp(true),
            },
            {
              icon: CircleHelp,
              title: "사용 가이드",
              shortcut: "",
              run: () => setHelp(true),
            },
          ]}
        />
      )}
      {settings && (
        <Modal title="환경 설정" close={() => setSettings(false)}>
          <section className="modalbody preferences">
            <fieldset className="theme-selector">
              <legend>화면 테마</legend>
              {(["light", "dark"] as const).map((mode) => (
                <button
                  type="button"
                  key={mode}
                  aria-pressed={theme === mode}
                  onClick={() => setTheme(mode)}
                >
                  <span
                    className="theme-sample"
                    data-theme={mode}
                    aria-hidden="true"
                  >
                    <span className="sample-explorer" />
                    <code>
                      <b>SELECT</b> id, name
                      <br />
                      <b>FROM</b> <i>customers</i>
                      <br />
                      <b>LIMIT</b> <em>100</em>
                    </code>
                  </span>
                  <span className="theme-caption">
                    {mode === "light" ? <Sun size={15} /> : <Moon size={15} />}
                    {mode === "light"
                      ? "Light Modern 2026"
                      : "Dark Modern 2026"}
                    {theme === mode && <Check size={16} />}
                  </span>
                </button>
              ))}
            </fieldset>
            <div>
              상단과 사이드바 배경
              <span className="spacer" />
              <div className="segments">
                {[true, false].map((enabled) => (
                  <button
                    key={String(enabled)}
                    aria-pressed={translucent === enabled}
                    className={translucent === enabled ? "sel" : ""}
                    onClick={() => {
                      setTranslucent(enabled);
                      save("shellTranslucent", enabled);
                    }}
                  >
                    {enabled ? "반투명" : "불투명"}
                  </button>
                ))}
              </div>
            </div>
            <small className="reduce-transparency">
              시스템의 투명도 줄이기 설정이 우선 적용됩니다.
            </small>
            <div>
              화면 전환
              <span className="spacer" />
              <div className="segments" role="group" aria-label="화면 전환">
                {[false, true].map((value) => (
                  <button
                    key={String(value)}
                    aria-pressed={reduced === value}
                    className={reduced === value ? "sel" : ""}
                    onClick={() => setReduced(value)}
                  >
                    {value ? "동작 줄이기" : "시스템 설정 따르기"}
                  </button>
                ))}
              </div>
            </div>
            <div>
              쿼리 어시스트
              <span className="spacer" />
              <div className="segments">
                {([true, false] as const).map((automatic) => (
                  <button
                    key={String(automatic)}
                    aria-pressed={autoAssist === automatic}
                    className={autoAssist === automatic ? "sel" : ""}
                    onClick={() => {
                      setAutoAssist(automatic);
                      save("autoAssist", automatic);
                    }}
                  >
                    {automatic ? "입력 중 자동 표시" : "수동 호출만"}
                  </button>
                ))}
              </div>
            </div>
            <div>
              새 탭의 기본 행 수<span className="spacer" />
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(+e.target.value);
                  save("pageSize", +e.target.value);
                }}
              >
                {[25, 50, 100, 250, 500, 1000].map((n) => (
                  <option key={n}>{n}</option>
                ))}
              </select>
            </div>
            <div>
              AI 도구 연동
              <span className="spacer" />
              <button onClick={openDialog(setMcp)}>
                <McpIcon />
                MCP 연결 가이드
              </button>
            </div>
            <div>
              개발용 데모
              <button
                className="plain demo-help"
                onClick={openDialog(setDemoGuide)}
              >
                준비 방법
              </button>
              <span className="spacer" />
              <button onClick={demo}>
                <Boxes size={15} />
                Docker 데모 연결 추가
              </button>
            </div>
            <p>
              연결 정보는 이 기기에, 비밀번호는 {credentialStore}에 저장합니다.
              데모는 소스 코드와 Docker가 필요하며 로컬 연결 7개를 추가하고
              MySQL의 orders를 엽니다.
            </p>
          </section>
          <footer>
            <span className="quarry-version">Quarry {version}</span>
            <button
              className="plain check-update"
              onClick={openDialog(updates.open)}
            >
              {updates.offer
                ? updates.offer.version + " 업데이트"
                : "업데이트 확인"}
            </button>
            <span className="spacer" />
            <button className="primary" onClick={() => setSettings(false)}>
              완료
            </button>
          </footer>
        </Modal>
      )}
      {mcp && <McpDialog control={control} close={() => setMcp(false)} />}
      {updates.visible && (
        <UpdateDialog updates={updates} dirty={hasDrafts} busy={hasJobs} />
      )}
      {demoGuide && <DemoGuide close={() => setDemoGuide(false)} />}
      {help && <Guide close={() => setHelp(false)} />}
    </div>
  );
}
function Guide({ close }: { close: () => void }) {
  return (
    <Modal title="Quarry 사용 가이드" close={close}>
      <section className="modalbody guide">
        <div>
          {Object.entries({
            "⌘ N": "새 연결",
            "⌘ K": "섹션 · 연결 · 객체 찾기",
            "⌘ P": "탭 · 객체 · 쿼리 · 작업 찾기",
            "⌘ 0": "직전 탭으로 전환",
            F8: "편집기에서 오류 위치로 이동",
            "⌘ 1~9": "탭 번호로 전환",
            "⌘ F": "표 · JSON · 편집기 찾기",
            "⌘ G": "표에서 행 번호로 이동",
            "⌥PageUp / ⌥PageDown": "이전 · 다음 페이지",
            "⌘ L": "표 필터 입력",
            "⌥↵": "현재 SQL 문장 실행 · 필터를 새 탭에서 조회",
            F2: "선택한 셀 편집",
            "⇧↵": "표에서 비교 기준 지정 · 기준 행과 비교",
            "⇧ ⌘ L": "SQL 문장 선택",
            "⇧ ⌘ C": "열 이름 포함 복사 · 찾기에서 일치 행 복사",
            "⌘ B": "사이드바",
            "⌘ T": "새 콘솔",
            "⇧ ⌘ T": "닫은 탭 다시 열기",
            "⌘ J": "쿼리 어시스트",
            Tab: "제안 적용 · 다음 입력 위치",
            "⌘ ↵": "쿼리 실행 · 편집 중 변경 비교",
            "⌘ S": "쿼리 저장",
            "⇧ ⌘ S": "쿼리 사본 저장",
            "⌘ W": "탭 닫기",
            "⌘ C": "선택한 셀 복사",
          }).map(([k, v]) => (
            <span key={k}>
              <kbd>{shortcut(k)}</kbd>
              {v}
            </span>
          ))}
        </div>
        <h3>섹션과 탭</h3>
        <p>
          빠른 전환에서 연결명과 객체 이름을 함께 검색하세요. 불러온 객체는
          Enter로 열고 {shortcut("⌥↵")}로 기본 쿼리를 새 콘솔에 준비합니다.{" "}
          {shortcut("⌘K")}로 같은 검색어를 탐색기에 넘길 수 있습니다.
        </p>
        <p>
          데이터 소스에서 섹션을 추가하고 연결을 선택하세요. 자주 쓰는 DB는 ‘DB
          바로가기’에서 여러 섹션에 넣을 수 있습니다. 항목을 끌어 순서를 바꾸고
          우클릭이나 Shift+F10으로 메뉴를 엽니다.
        </p>
        <p>
          탭을 우클릭해 고정합니다. 여러 탭을 닫아도 고정한 탭, 미저장 탭과 실행
          중인 탭은 남습니다. 사이드바와 편집기의 구분선은 드래그로 조절하고
          더블클릭으로 초기화합니다.
        </p>
        <h3>탐색과 편집</h3>
        <p>
          셀에서 F2로 편집하고 {shortcut("⌘↵")}로 저장할 값을 비교하세요. Esc로
          편집에 돌아갑니다. 입력을 모두 초기화했다면 다른 값을 입력하기 전에
          {shortcut(" ⌘Z")}로 복구할 수 있습니다.
        </p>
        <p>
          열 제목을 클릭해 정렬하고 우클릭해 왼쪽 열을 고정합니다. 셀을 두 번
          누르면 상세 정보가 열립니다. 셀을 우클릭해 조건을 추가하거나 값을
          제외하세요. 필터 오류가 나면 Esc로 이전 조건을 복원합니다. 시계
          버튼으로 같은 탭의 최근 필터를 다시 적용할 수 있습니다.
        </p>
        <p>
          Shift를 누르고 열 제목을 클릭하면 현재 페이지에서 해당 열을
          선택합니다. 하단에서 선택한 값의 합계와 평균을 확인하고 복사할 수
          있습니다. 차트 막대를 누르면 집계에 쓰인 행을 볼 수 있습니다. SQL 행을
          수정하거나 삭제하려면 기본 키가 필요합니다.
        </p>
        <h3>콘솔</h3>
        <p>
          {shortcut("⌘P")}로 쿼리 본문을 찾으면 일치하는 위치로 이동합니다. 다른
          DB에서 비교하려면 ‘다른 연결에서 열기’를 누르세요. 새 콘솔에서 대상을
          확인한 뒤 직접 실행할 수 있습니다.
        </p>
        <p>
          입력 중에 나타나는 제안을 ↑ ↓로 고르고 Tab 또는 Enter로 적용하세요.
          Esc로 목록을 닫고 {shortcut("⌘J")}로 다시 열 수 있습니다. SQL은 테이블
          별칭 뒤에 점을 입력하면 열과 타입을 보여 줍니다. MongoDB 필드는 조회한
          문서에서, Redis 키는 탐색기에서 불러온 목록에서 제안합니다.
        </p>
        <p>
          여러 셀을 선택하면 해당 영역만, 차트에서는 현재 페이지의 집계 결과를
          기본으로 저장합니다. 내보내기에서 저장 범위를 바꿀 수 있습니다. 전체
          결과는 다시 조회합니다. 요청마다 새 세션을 사용하므로 여러 실행에 걸친
          트랜잭션은 지원하지 않습니다.
        </p>
        <pre>
          {
            'SELECT * FROM orders WHERE status = \'paid\';\n{"find":"orders","filter":{"status":"paid"}}\nHGETALL inventory:SKU-104'
          }
        </pre>
        <h3>업무용 연결</h3>
        <p>
          읽기 전용 옵션은 실수를 줄이는 보조 장치입니다. 운영 환경에서는 DB
          계정 자체의 권한을 제한하세요. 콘솔의 취소는 응답 대기를 중단하며
          서버에서 실행된 변경은 되돌리지 않습니다.
        </p>
      </section>
    </Modal>
  );
}
const root = createRoot(document.getElementById("root")!);
root.render(<App />);
if (import.meta.hot) import.meta.hot.dispose(() => root.unmount());

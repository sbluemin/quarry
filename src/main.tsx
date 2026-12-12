import { setTheme as setAppTheme } from "@tauri-apps/api/app";
import { invoke, isTauri } from "@tauri-apps/api/core";
import { Switcher } from "./Switcher";
import { Titlebar, platform } from "./Titlebar";
import { Welcome } from "./Welcome";
import { createRoot } from "react-dom/client";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  Database,
  History,
  Bookmark,
  SquareTerminal,
  Settings2,
  X,
  Plus,
  LockKeyhole,
  CircleHelp,
  Trash2,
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
  initialProfile,
  load,
  save,
  redis,
  type Profile,
  type Target,
  type Tab,
  type Edit,
  type Snippet,
  type DbObject,
} from "./core";
import { IconBtn, Modal, Confirm, Brand, Spinner, ErrorBox } from "./ui";
import { Explorer, useExplorerCatalog } from "./Explorer";
import { Connection } from "./Connection";
import { EditDialog } from "./EditDialog";
import { Workspace } from "./Workspace";
import "./themes.css";
import "./styles.css";
import "./workbench.css";
import "./shell.css";

type Panel = "tree" | "saved" | "history";

const objectKey = (t: Target) =>
  JSON.stringify([t.id, t.database, t.object?.schema, t.object?.name]);
const tabFor = (t: Target): Tab => ({
  ...t,
  title: t.object!.name,
  uid: uid(),
});
function App() {
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const metadata = useExplorerCatalog(profiles);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState("");
  const [panel, setPanel] = useState<Panel>("tree");
  const [collapsed, setCollapsed] = useState(false);
  const [width, setWidth] = useState(() => load("sidewidth", 272));
  const [theme, setTheme] = useState<"light" | "dark">(() =>
    document.documentElement.dataset.theme === "dark" ? "dark" : "light",
  );
  const [translucent, setTranslucent] = useState(() =>
    load("shellTranslucent", true),
  );
  const [pageSize, setPageSize] = useState(() => load("pageSize", 100));
  const [autoAssist, setAutoAssist] = useState(() => load("autoAssist", true));
  const [tabs, setTabs] = useState<Tab[]>([]);
  const [discard, setDiscard] = useState<Tab>();
  const [busy, setBusy] = useState<Record<string, boolean>>({});
  const [dirty, setDirty] = useState<Record<string, boolean>>({});
  const [active, setActive] = useState("");
  const [focus, setFocus] = useState<Target>();
  const [connection, setConnection] = useState<Profile>();
  const [edit, setEdit] = useState<Edit>();
  const [switching, setSwitching] = useState(false);
  const [settings, setSettings] = useState(false);
  const [help, setHelp] = useState(false);
  const [revision, setRevision] = useState(0);
  const [refresh, setRefresh] = useState<{ key: string; seq: number }>({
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
  const [toast, setToast] = useState("");
  const timer = useRef<number>(0);
  const count = useRef(0);
  const tab = tabs.find((t) => t.uid === active);
  const profile = (id?: string) => profiles.find((p) => p.id === id);
  const p = profile(tab?.id);
  function notify(text: string) {
    setToast(text);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setToast(""), 3600);
  }
  function select(t: Tab) {
    setActive(t.uid);
    setFocus(t);
  }
  function open(t: Target) {
    const old = tabs.find((a) => a.object && objectKey(a) === objectKey(t));
    if (old) {
      select(old);
      return;
    }
    const item = tabFor(t);
    setTabs((prev) => [...prev, item]);
    select(item);
  }
  function openConsole(
    target: Target | undefined = focus ?? tab,
    query?: string,
    limit?: number,
    snippet?: Snippet,
  ) {
    if (snippet?.bookmarkId) {
      const existing = tabs.find((a) => a.bookmarkId === snippet.bookmarkId);
      if (existing) {
        select(existing);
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
      title: snippet?.bookmarkId ? snippet.label : "콘솔 " + ++count.current,
      bookmarkId: snippet?.bookmarkId,
      limit,
      text: query ?? defaultQuery(c, target?.object),
    };
    setTabs((prev) => [...prev, item]);
    select(item);
  }
  function openSnippet(s: Snippet) {
    openConsole(s, s.query, s.limit, s);
  }
  function searchTree() {
    setPanel("tree");
    setCollapsed(false);
    requestAnimationFrame(() => {
      const field = document.getElementById(
        "tree-search",
      ) as HTMLInputElement | null;
      field?.focus();
      field?.select();
    });
  }
  function removeTabs(by: (t: Tab) => boolean) {
    const remaining = tabs.filter((t) => !by(t));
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
    else removeTabs((a) => a.uid === t.uid);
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
        const last = load<Target | null>("last", null);
        if (autoDemo)
          open({
            id: "demo-13306",
            database: "quarry_demo",
            object: { name: "orders", schema: "", kind: "table" },
          });
        else if (
          last?.object &&
          last.id.startsWith("demo-") &&
          list.some((p) => p.id === last.id)
        )
          open(last);
      })
      .catch((e) => setError(String(e)))
      .finally(() => setReady(true));
  }, []);
  useEffect(() => {
    if (!isTauri()) return;
    // Include edit dialogs and pending console operations without persisting any text.
    let prev = false;
    function sync() {
      const value = !!document.querySelector('[data-unsaved="true"]');
      if (prev === value) return;
      prev = value;
      void invoke("set_unsaved", { value }).catch((e) =>
        console.warn("종료 확인 설정 실패", e),
      );
    }
    const shell = document.querySelector(".shell");
    const observer = new MutationObserver((changes) => {
      if (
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
    document.documentElement.dataset.theme = theme;
    save("theme", theme);
    // Match the native title bar and system dialogs to the workspace.
    void setAppTheme(theme).catch((err) =>
      console.warn("창 테마 적용 실패", err),
    );
  }, [theme]);
  useEffect(() => {
    if (tab?.object)
      save(
        "last",
        tab.id.startsWith("demo-")
          ? { id: tab.id, database: tab.database, object: tab.object }
          : null,
      );
    else if (ready && !tabs.some((t) => t.object)) save("last", null);
  }, [active, ready, tabs.length]);
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (document.querySelector("dialog[open]")) return;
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
      if (e.shiftKey) return;
      if (/^[1-9]$/.test(k) && tabs[Number(k) - 1]) {
        e.preventDefault();
        select(tabs[Number(k) - 1]);
        return;
      }
      if (["k", "t", "b", "w", ",", "n", "p"].includes(k)) {
        e.preventDefault();
        if (k === "p") setSwitching(true);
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
  function storeSnippets(list: Snippet[]) {
    if (save("saved", list)) {
      setSaved(list);
      setTabs((prev) =>
        prev.map((t) =>
          t.bookmarkId && !list.some((s) => s.bookmarkId === t.bookmarkId)
            ? { ...t, bookmarkId: undefined }
            : t,
        ),
      );
      return true;
    }
    notify("저장 공간을 확인하세요.");
    return false;
  }
  function onSaved(c: Profile) {
    setConnection(undefined);
    const exists = profile(c.id);
    setProfiles(
      exists ? profiles.map((a) => (a.id === c.id ? c : a)) : [...profiles, c],
    );
    if (
      exists &&
      (c.host !== exists.host ||
        c.port !== exists.port ||
        c.engine !== exists.engine ||
        c.username !== exists.username ||
        c.authSource !== exists.authSource ||
        c.tls !== exists.tls ||
        c.trustCert !== exists.trustCert ||
        c.database !== exists.database)
    )
      removeTabs((a) => a.id === c.id);
    setFocus({ id: c.id, database: c.database });
    setCollapsed(false);
    setPanel("tree");
    notify("연결을 저장했습니다.");
  }
  function edited(obj: DbObject) {
    if (!edit) return;
    const t = {
      id: edit.target.id,
      database: edit.target.database,
      object: obj,
    };
    const key = objectKey(t);
    setEdit(undefined);
    notify("변경 사항을 적용했습니다.");
    if (redis(profile(t.id)!.engine)) {
      setRevision((x) => x + 1);
      if (edit.mode === "delete") {
        removeTabs((a) => objectKey(a) === key);
        return;
      }
      if (edit.mode === "insert") open(t);
    }
    setRefresh((prev) => ({ key, seq: prev.seq + 1 }));
  }
  function resize(e: React.PointerEvent) {
    const start = e.clientX;
    const move = (ev: PointerEvent) => {
      const n = Math.max(208, Math.min(460, width + ev.clientX - start));
      setWidth(n);
      save("sidewidth", n);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener(
      "pointerup",
      () => window.removeEventListener("pointermove", move),
      { once: true },
    );
  }
  return (
    <div
      className="shell"
      data-platform={platform}
      data-translucent={translucent}
      style={
        {
          "--sidebar-size": collapsed ? "0px" : `min(40vw, ${width}px)`,
        } as React.CSSProperties
      }
      data-unsaved={
        Object.values(dirty).some(Boolean) || Object.values(busy).some(Boolean)
      }
    >
      <Titlebar
        tabs={tabs}
        active={active}
        profile={profile}
        busy={busy}
        dirty={dirty}
        select={select}
        closeTab={closeTab}
        openConsole={() => openConsole()}
        toggleSidebar={() => setCollapsed(!collapsed)}
        openSwitcher={() => setSwitching(true)}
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
        <IconBtn title="새 콘솔 (⌘T)" onClick={() => openConsole()}>
          <SquareTerminal />
        </IconBtn>
        <div className="spacer" />
        <IconBtn
          title={theme === "dark" ? "라이트 테마로 전환" : "다크 테마로 전환"}
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
        >
          {theme === "dark" ? <Sun /> : <Moon />}
        </IconBtn>
        <IconBtn title="사용 가이드" onClick={() => setHelp(true)}>
          <CircleHelp />
        </IconBtn>
        <IconBtn title="환경 설정" onClick={() => setSettings(true)}>
          <Settings2 />
        </IconBtn>
      </nav>
      <aside className="sidebar" hidden={collapsed}>
        <div className="side-inner" hidden={panel !== "tree"}>
          <Explorer
            profiles={profiles}
            metadata={metadata}
            select={setFocus}
            active={tab}
            expand={focus?.id ?? ""}
            open={open}
            console={openConsole}
            configure={setConnection}
            add={() => setConnection(initialProfile())}
            revision={revision}
            addKey={(target) =>
              setEdit({ target, mode: "insert", columns: [] })
            }
          />
          <button
            className="add-source"
            onClick={() => setConnection(initialProfile())}
          >
            <Plus size={15} />
            연결 추가<kbd>⌘ N</kbd>
          </button>
        </div>
        {panel !== "tree" && (
          <SnippetList
            key={panel}
            history={panel === "history"}
            entries={panel === "history" ? history : saved}
            profile={profile}
            open={openSnippet}
            update={panel === "history" ? setHistory : storeSnippets}
          />
        )}
        <div className="side-resize" onPointerDown={resize} />
      </aside>
      <main>
        <ErrorBox error={error} />
        {!ready ? (
          <div className="center">
            <Spinner />
          </div>
        ) : (
          !tab && (
            <Welcome
              profiles={profiles}
              console={openConsole}
              connect={() => setConnection(initialProfile())}
              demo={demo}
              help={() => setHelp(true)}
              browse={searchTree}
            />
          )
        )}
        {tabs.map((t) => {
          const c = profile(t.id);
          if (!c) return null;
          return (
            <Workspace
              key={t.uid}
              t={t}
              p={c}
              active={active === t.uid}
              theme={theme}
              autoAssist={autoAssist}
              objects={metadata.catalog.get(c)?.objects.get(t.database)}
              pageSize={t.limit ?? pageSize}
              revision={refresh.key === objectKey(t) ? refresh.seq : 0}
              edit={setEdit}
              notify={notify}
              openConsole={openConsole}
              configure={() => setConnection(c)}
              record={(s) => setHistory((prev) => [s, ...prev].slice(0, 100))}
              busy={(v) => setBusy((prev) => ({ ...prev, [t.uid]: v }))}
              dirty={(v) =>
                setDirty((prev) =>
                  prev[t.uid] === v ? prev : { ...prev, [t.uid]: v },
                )
              }
              bookmark={(s) => {
                const bookmarkId = t.bookmarkId ?? uid();
                const ok = storeSnippets([
                  { ...s, bookmarkId },
                  ...saved.filter((a) => a.bookmarkId !== bookmarkId),
                ]);
                if (!ok) return false;
                setTabs((prev) =>
                  prev.map((a) =>
                    a.uid === t.uid ? { ...a, title: s.label, bookmarkId } : a,
                  ),
                );
                notify("‘" + s.label + "’ 쿼리를 저장했습니다.");
                setPanel("saved");
                setCollapsed(false);
                return ok;
              }}
              refreshTree={() => setRevision((x) => x + 1)}
            />
          );
        })}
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
              {tab?.database || "기본 DB"}
            </>
          ) : (
            <>
              <Server size={13} />
              {profiles.length}개 연결
            </>
          )}
          <span className="spacer" />
          {p && (
            <button className="plain" onClick={() => setConnection(p)}>
              {p.readOnly ? <LockKeyhole size={12} /> : <Settings2 size={12} />}
              {p.readOnly ? "읽기 전용" : "읽기 / 쓰기"}
            </button>
          )}
          <i className="sep" />
          <span className="tab-count">{tabs.length}개 탭</span>
        </div>
      </main>
      {toast && (
        <div role="status" className="toast">
          <Check size={15} />
          {toast}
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
          close={() => setConnection(undefined)}
          saved={onSaved}
          removed={(id) => {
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
          close={() => setEdit(undefined)}
          done={edited}
        />
      )}
      {switching && (
        <Switcher
          tabs={tabs}
          active={active}
          dirty={dirty}
          saved={saved}
          select={select}
          open={openSnippet}
          profile={profile}
          close={() => setSwitching(false)}
          actions={[
            { title: "데이터 소스에서 찾기", shortcut: "⌘ K", run: searchTree },
            { title: "새 콘솔", shortcut: "⌘ T", run: () => openConsole() },
            {
              title: "새 연결",
              shortcut: "⌘ N",
              run: () => setConnection(initialProfile()),
            },
            {
              title: "실행 기록",
              shortcut: "",
              run: () => {
                setPanel("history");
                setCollapsed(false);
              },
            },
            {
              title: "사이드바 표시 전환",
              shortcut: "⌘ B",
              run: () => setCollapsed(!collapsed),
            },
            {
              title:
                theme === "dark"
                  ? "라이트 테마 · Light Modern 2026"
                  : "다크 테마 · Dark Modern 2026",
              shortcut: "",
              run: () => setTheme(theme === "dark" ? "light" : "dark"),
            },
            {
              title: "환경 설정",
              shortcut: "⌘ ,",
              run: () => setSettings(true),
            },
            { title: "사용 가이드", shortcut: "", run: () => setHelp(true) },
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
              로컬 테스트 환경
              <span className="spacer" />
              <button onClick={demo}>
                <Boxes size={15} />
                Docker 데모 연결 추가
              </button>
            </div>
            <p>
              연결 정보는 이 Mac에, 사용자 비밀번호는 키체인에 저장합니다.
              데모는 로컬 컨테이너의 고정 개발 계정을 사용합니다.
            </p>
          </section>
          <footer>
            <button className="primary" onClick={() => setSettings(false)}>
              완료
            </button>
          </footer>
        </Modal>
      )}
      {help && <Guide close={() => setHelp(false)} />}
    </div>
  );
}
function SnippetList({
  history,
  entries,
  profile,
  open,
  update,
}: {
  history: boolean;
  entries: Snippet[];
  profile: (id: string) => Profile | undefined;
  open: (s: Snippet) => void;
  update: (s: Snippet[]) => void;
}) {
  const [q, setQ] = useState("");
  const [clear, setClear] = useState(false);
  const [deleting, setDeleting] = useState<Snippet>();
  const filtered = entries.filter(
    (s) =>
      profile(s.id) &&
      [s.query, s.label, profile(s.id)?.name, s.database]
        .join(" ")
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  return (
    <div className="side-inner">
      <div className="section-title">
        <h2>{history ? "실행 기록" : "저장한 쿼리"}</h2>
        <span className="spacer" />
        <IconBtn
          title="모두 삭제"
          disabled={!entries.length}
          onClick={() => setClear(true)}
        >
          <Trash2 />
        </IconBtn>
      </div>
      <input
        className="snippet-search"
        aria-label="쿼리 검색"
        placeholder="이름, 연결, 쿼리 검색"
        onKeyDown={(e) => {
          if (e.key === "Escape") setQ("");
          if (
            e.key === "Enter" &&
            filtered.length &&
            !e.nativeEvent.isComposing
          )
            open(filtered[0]);
        }}
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      <div className="tree">
        {!filtered.length && (
          <div className="snippet-empty">
            {history ? <History size={22} /> : <Bookmark size={22} />}
            <strong>
              {q
                ? "검색 결과가 없습니다"
                : history
                  ? "아직 실행한 쿼리가 없습니다"
                  : "저장한 쿼리가 없습니다"}
            </strong>
            {q ? (
              <button className="plain" onClick={() => setQ("")}>
                검색 지우기
              </button>
            ) : (
              <p>
                {history
                  ? "이 세션에서 실행한 쿼리를 여기서 다시 열 수 있습니다."
                  : "콘솔에서 ⌘S로 자주 쓰는 쿼리를 저장하세요."}
              </p>
            )}
          </div>
        )}
        {filtered.map((s) => {
          const p = profile(s.id)!;
          return (
            <div className="snippet" key={s.bookmarkId ?? s.date}>
              <button className="plain" onClick={() => open(s)}>
                <b className="ell">
                  <Brand engine={p.engine} size={15} />
                  {history ? new Date(s.date).toLocaleString("ko-KR") : s.label}
                </b>
                <code>{s.query.slice(0, 200)}</code>
                <small>
                  {p.name} · {s.database} {s.ms != null && " · " + s.ms + " ms"}
                </small>
              </button>
              <IconBtn
                title="항목 삭제"
                onClick={() =>
                  history
                    ? update(entries.filter((a) => a !== s))
                    : setDeleting(s)
                }
              >
                <X />
              </IconBtn>
            </div>
          );
        })}
      </div>
      <p className="sidehint">
        {history
          ? "현재 세션에서 성공한 최근 100개 명령만 표시합니다."
          : "콘솔에서 ⌘S로 쿼리를 저장할 수 있습니다."}
      </p>
      {deleting && (
        <Confirm
          title="저장한 쿼리 삭제"
          body={<>‘{deleting.label}’을 이 Mac에서 삭제할까요?</>}
          action="삭제"
          onCancel={() => setDeleting(undefined)}
          onOk={() => {
            update(entries.filter((a) => a !== deleting));
            setDeleting(undefined);
          }}
        />
      )}
      {clear && (
        <Confirm
          title="목록 지우기"
          body="이 목록의 항목을 모두 삭제할까요?"
          action="삭제"
          onCancel={() => setClear(false)}
          onOk={() => {
            update([]);
            setClear(false);
          }}
        />
      )}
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
            "⌘ K": "소스 및 객체 찾기",
            "⌘ P": "탭 · 쿼리 · 작업 찾기",
            "⌘ 1~9": "탭 번호로 전환",
            "⌘ F": "표 또는 편집기 찾기",
            "⌘ L": "표 필터 입력",
            "⇧ ⌘ L": "SQL 문장 선택",
            "⇧ ⌘ C": "열 이름 포함 복사",
            "⌘ B": "사이드바",
            "⌘ T": "새 콘솔",
            "⌘ J": "쿼리 어시스트",
            Tab: "제안 적용 · 다음 입력 위치",
            "⌘ ↵": "선택 영역 또는 전체 실행",
            "⌘ S": "쿼리 저장",
            "⌘ W": "탭 닫기",
            "⌘ C": "선택한 셀 복사",
          }).map(([k, v]) => (
            <span key={k}>
              <kbd>{k}</kbd>
              {v}
            </span>
          ))}
        </div>
        <h3>탐색과 편집</h3>
        <p>
          연결을 펼쳐 테이블, 컬렉션 또는 키를 여세요. 열 제목을 누르면
          정렬하고, 셀을 두 번 누르면 값을 자세히 봅니다. 우클릭으로 값 복사와
          필터 적용이 가능합니다. SQL 행을 수정하거나 삭제하려면 기본 키가
          필요합니다.
        </p>
        <h3>콘솔</h3>
        <p>
          입력 중에 나타나는 제안을 ↑ ↓로 고르고 Tab 또는 Enter로 적용하세요.
          Esc로 목록을 닫고 ⌘J로 다시 열 수 있습니다. SQL은 테이블 별칭 뒤에
          점을 입력하면 열과 타입을 보여 줍니다. MongoDB 필드는 조회한 문서에서,
          Redis 키는 탐색기에서 불러온 목록에서 제안합니다.
        </p>
        <p>
          요청마다 새 세션을 사용하므로 여러 실행에 걸친 트랜잭션은 지원하지
          않습니다.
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

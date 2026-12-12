import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ChevronRight,
  Database,
  Table2,
  FileJson2,
  KeyRound,
  Eye,
  LockKeyhole,
  Plus,
  RefreshCw,
  Search,
  SquareTerminal,
  Settings2,
  X,
  ChevronDown,
  CornerDownLeft,
  SearchX,
} from "lucide-react";
import {
  api,
  engines,
  redis,
  type Profile,
  type Target,
  type Tab,
  type DbObject,
} from "./core";
import { Brand, IconBtn, Spinner, ErrorBox } from "./ui";
import "./explorer.css";

type Actions = {
  active?: Tab;
  select: (t: Target) => void;
  open: (t: Target) => void;
  console: (t: Target) => void;
  configure: (p: Profile) => void;
  addKey: (t: Target) => void;
};

// Search only metadata fetched by the tree during this session. Never open a
// connection on a keystroke, and don't reuse metadata after a profile changes.
type Catalog = { databases: string[]; objects: Map<string, DbObject[]> };
const empty: Catalog = { databases: [], objects: new Map() };
type Update = (p: Profile, change: (prev: Catalog) => Catalog) => void;
type Hit = {
  p: Profile;
  db?: string;
  object?: DbObject;
  name: string;
  detail: string;
  rank: number;
};
const label = (o: DbObject) =>
  (o.schema && o.schema !== "dbo" ? o.schema + "." : "") + o.name;
const databaseLabel = (p: Profile, db: string) =>
  redis(p.engine) ? "DB " + db : db;
function objectIcon(p: Profile, o: DbObject) {
  if (redis(p.engine)) return KeyRound;
  if (o.kind === "view") return Eye;
  return p.engine === "mongodb" ? FileJson2 : Table2;
}

function findMatches(
  profiles: Profile[],
  catalog: Map<Profile, Catalog>,
  query: string,
  active?: Tab,
) {
  if (!query) return [];
  const hits: Hit[] = [];
  const terms = query.split(/\s+/);
  for (const p of profiles) {
    function add(name: string, detail: string, db?: string, object?: DbObject) {
      const lower = (
        object?.schema === "dbo" ? "dbo." + name : name
      ).toLowerCase();
      const path = (detail + " " + name).toLowerCase();
      if (!terms.every((term) => path.includes(term))) return;
      // A connection name on its own should not list all of its children.
      if (db && !terms.some((term) => lower.includes(term))) return;
      const rank =
        lower === query
          ? 0
          : lower.startsWith(query)
            ? 1
            : lower.includes(query)
              ? 2
              : 3;
      hits.push({ p, name, detail, db, object, rank });
    }
    add(p.name, engines[p.engine][0] + " · " + p.host + ":" + p.port);
    const info = catalog.get(p);
    if (!info) continue;
    for (const db of new Set([...info.databases, ...info.objects.keys()])) {
      const title = databaseLabel(p, db);
      add(title, p.name, db);
      for (const obj of info.objects.get(db) ?? []) {
        add(label(obj), p.name + " · " + title, db, obj);
      }
    }
  }
  return hits.sort(
    (a, b) =>
      a.rank - b.rank ||
      Number(b.p.id === active?.id) - Number(a.p.id === active?.id),
  );
}

function treeKeys(e: React.KeyboardEvent<HTMLDivElement>) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const current = e.target as HTMLElement;
  if (
    !current.matches(
      "button.node, button.leaf, button.showmore, button.more-keys",
    )
  )
    return;
  const branch = current.closest(".branch");
  const source = current.closest(".source");
  const expanded = current.getAttribute("aria-expanded");
  const focus = (target?: HTMLElement | null) => target?.focus();
  if (e.key === "ArrowLeft") {
    e.preventDefault();
    if (expanded === "true") current.click();
    else if (branch && !current.matches(".node"))
      focus(branch.querySelector(".node"));
    else focus(source?.querySelector(".node"));
  } else if (e.key === "ArrowRight") {
    e.preventDefault();
    if (expanded === "false") current.click();
    else if (expanded === "true") {
      if (branch) focus(branch.querySelector(".leaf"));
      else focus(source?.querySelector(".branch:not([hidden]) .node"));
    }
  } else if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
    e.preventDefault();
    const nodes = [
      ...e.currentTarget.querySelectorAll<HTMLElement>(
        "button.node, button.leaf, button.showmore, button.more-keys",
      ),
    ].filter((n) => n.getClientRects().length);
    const index = nodes.indexOf(current);
    focus(
      e.key === "Home"
        ? nodes[0]
        : e.key === "End"
          ? nodes.at(-1)
          : nodes[index + (e.key === "ArrowDown" ? 1 : -1)],
    );
  }
}

export function useExplorerCatalog(profiles: Profile[]) {
  const [catalog, setCatalog] = useState(new Map<Profile, Catalog>());
  useEffect(() => {
    setCatalog(
      (prev) => new Map([...prev].filter(([p]) => profiles.includes(p))),
    );
  }, [profiles]);
  const update: Update = useCallback((p, change) => {
    setCatalog((prev) => new Map(prev).set(p, change(prev.get(p) ?? empty)));
  }, []);
  return { catalog, update };
}

export function Explorer(
  props: Actions & {
    metadata: ReturnType<typeof useExplorerCatalog>;
    profiles: Profile[];
    add: () => void;
    revision: number;
    expand: string;
  },
) {
  const [search, setSearch] = useState("");
  const [rev, setRev] = useState(0);
  const { catalog, update } = props.metadata;
  const [reveal, setReveal] = useState<Hit>();
  const [cursor, setCursor] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const tree = useRef<HTMLDivElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const query = search.trim().toLowerCase();
  const matches = useMemo(
    () => findMatches(props.profiles, catalog, query, props.active),
    [props.profiles, catalog, query, props.active],
  );
  const count = Math.min(100, matches.length);
  const position = Math.min(cursor, count - 1);

  useLayoutEffect(() => {
    results.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [query, position]);
  useLayoutEffect(() => {
    if (!reveal) return;
    // Give collapsed ancestors a layout pass to open before focusing the hit.
    const frame = requestAnimationFrame(() => {
      const target = tree.current?.querySelector<HTMLElement>("[data-reveal]");
      target?.focus({ preventScroll: true });
      target?.scrollIntoView({ block: "nearest" });
      setReveal(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [reveal]);

  function reset() {
    setSearch("");
    setCursor(0);
    input.current?.focus();
  }
  function choose(hit: Hit) {
    const target = {
      id: hit.p.id,
      database: hit.db ?? hit.p.database,
      object: hit.object,
    };
    reset();
    setReveal(hit);
    if (hit.object) props.open(target);
    else props.select(target);
  }
  function searchKeys(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      if (search) reset();
      else input.current?.blur();
    } else if (e.key === "Enter" && matches[position]) {
      e.preventDefault();
      choose(matches[position]);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (count)
        setCursor(
          (position + (e.key === "ArrowDown" ? 1 : -1) + count) % count,
        );
      else if (!query)
        tree.current?.querySelector<HTMLElement>(".node")?.focus();
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      input.current?.select();
    }
  }

  return (
    <>
      <div className="section-title">
        <h2>데이터 소스</h2>
        <span className="spacer" />
        <IconBtn title="목록 새로고침" onClick={() => setRev((x) => x + 1)}>
          <RefreshCw />
        </IconBtn>
        <IconBtn title="연결 추가" onClick={props.add}>
          <Plus />
        </IconBtn>
      </div>
      <div className="search nav-search">
        <Search size={15} />
        <input
          id="tree-search"
          ref={input}
          role="combobox"
          aria-expanded={!!query}
          aria-controls="nav-matches"
          aria-autocomplete="list"
          aria-activedescendant={
            position >= 0 ? "nav-hit-" + position : undefined
          }
          aria-label="소스 및 객체 검색"
          placeholder="소스 및 객체 검색"
          autoComplete="off"
          spellCheck={false}
          value={search}
          onFocus={(e) => e.currentTarget.select()}
          onChange={(e) => {
            setSearch(e.target.value);
            setCursor(0);
          }}
          onKeyDown={searchKeys}
        />
        {search ? (
          <IconBtn title="검색 지우기" onClick={reset}>
            <X />
          </IconBtn>
        ) : (
          <kbd>⌘ K</kbd>
        )}
      </div>
      <div className="nav-search-pane" hidden={!query}>
        <div className="nav-scope" role="status">
          연결과 불러온 항목
          <strong>{matches.length.toLocaleString()}건</strong>
        </div>
        <div
          id="nav-matches"
          ref={results}
          role="listbox"
          aria-label="검색 결과"
        >
          {matches.slice(0, count).map((hit, i) => {
            const Icon = hit.object ? objectIcon(hit.p, hit.object) : Database;
            return (
              <button
                className="nav-hit"
                role="option"
                tabIndex={-1}
                key={i}
                id={"nav-hit-" + i}
                title={hit.name + " · " + hit.detail}
                aria-selected={i === position}
                onClick={() => choose(hit)}
              >
                {hit.db ? (
                  <Icon size={16} />
                ) : (
                  <Brand engine={hit.p.engine} size={17} />
                )}
                <span>
                  <b className="ell">{hit.name}</b>
                  <small className="ell">{hit.detail}</small>
                </span>
                {i === position && <CornerDownLeft size={14} />}
              </button>
            );
          })}
        </div>
        {!count && (
          <div className="nav-empty">
            <SearchX size={22} />
            <strong>검색 결과가 없습니다</strong>
            <small>연결과 DB를 펼쳐 목록을 불러온 뒤 다시 검색하세요.</small>
            <button onClick={reset}>목록으로 돌아가기</button>
          </div>
        )}
        {matches.length > count && (
          <small className="nav-limit">
            상위 {count}건 표시 · 검색어를 좁혀 보세요.
          </small>
        )}
        <div className="nav-keys">
          <kbd>↑ ↓</kbd> 이동 <kbd>↵</kbd> 열기 <kbd>Esc</kbd> 닫기
        </div>
      </div>
      <div
        className="tree source-tree"
        hidden={!!query}
        ref={tree}
        onKeyDown={treeKeys}
      >
        {props.profiles.map((p) => (
          <Source
            {...props}
            key={JSON.stringify(p)}
            p={p}
            revision={rev + props.revision}
            info={catalog.get(p) ?? empty}
            update={update}
            reveal={reveal?.p === p ? reveal : undefined}
          />
        ))}
        {!props.profiles.length && (
          <button onClick={props.add} className="plain">
            <Plus size={15} />새 연결
          </button>
        )}
      </div>
    </>
  );
}

type SourceProps = Actions & {
  p: Profile;
  revision: number;
  info: Catalog;
  update: Update;
  expand: string;
  reveal?: Hit;
};
function Source(props: SourceProps) {
  const {
    p,
    active,
    console: openConsole,
    revision,
    reveal,
    info,
    update,
  } = props;
  const [open, setOpen] = useState(
    p.id === props.expand || active?.id === p.id,
  );
  const [all, setAll] = useState(!p.database);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const selected = active?.id === p.id;
  const current = selected ? active.database : p.database;
  useLayoutEffect(() => {
    if (props.expand === p.id || reveal || selected) setOpen(true);
    if (reveal?.db && reveal.db !== p.database) setAll(true);
  }, [props.expand, p.id, reveal, selected]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setBusy(true);
    setError("");
    api
      .run(p.id, { action: "databases" })
      .then((o) => {
        if (!live) return;
        const databases = o.objects.map((b) => b.name);
        const allowed = new Set([...databases, p.database, current]);
        update(p, (prev) => ({
          databases,
          objects: new Map(
            [...prev.objects].filter(([name]) => allowed.has(name)),
          ),
        }));
      })
      .catch((e) => {
        if (live) setError(String(e));
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [open, p, revision, update]);
  const target = { id: p.id, database: current };
  const dbNames = [
    ...new Set([p.database, current, ...info.databases].filter(Boolean)),
  ];
  const shown = new Set(
    dbNames.filter((n) => all || n === p.database || n === current),
  );
  return (
    <div className="source">
      <div
        className={"treeline source-row" + (selected ? " active-source" : "")}
      >
        <button
          className="node"
          data-reveal={reveal && !reveal.db ? "" : undefined}
          title={
            p.name +
            " · " +
            p.host +
            ":" +
            p.port +
            (p.readOnly ? " · 읽기 전용" : "")
          }
          aria-label={p.name}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
            if (!open) props.select(target);
          }}
        >
          <ChevronRight className={open ? "rotated" : ""} size={14} />
          <Brand engine={p.engine} />
          <span className="ell">{p.name}</span>
          {p.readOnly && <LockKeyhole size={12} />}
          {busy && open ? (
            <Spinner />
          ) : (
            open && <i className={"dot " + (error ? "offline" : "")} />
          )}
        </button>
        <div className="tree-tools">
          <IconBtn title={p.name + " 콘솔"} onClick={() => openConsole(target)}>
            <SquareTerminal />
          </IconBtn>
          <IconBtn title={p.name + " 설정"} onClick={() => props.configure(p)}>
            <Settings2 />
          </IconBtn>
        </div>
      </div>
      <div hidden={!open}>
        <ErrorBox error={error} />
        {dbNames
          .filter((db) => shown.has(db) || info.objects.has(db))
          .map((db) => (
            <Branch
              {...props}
              db={db}
              key={db}
              visible={open && shown.has(db)}
              reveal={reveal?.db === db ? reveal : undefined}
            />
          ))}
        {(dbNames.length > shown.size ||
          (all && !!p.database && dbNames.length > 1)) && (
          <button className="showmore plain" onClick={() => setAll(!all)}>
            <ChevronDown className={all ? "up" : ""} size={12} />
            {all
              ? "기본 DB만 표시"
              : "다른 DB " + (dbNames.length - shown.size) + "개"}
          </button>
        )}
      </div>
    </div>
  );
}
function Branch(props: SourceProps & { db: string; visible: boolean }) {
  const { active, p, db, visible, reveal, revision, update } = props;
  const target = { id: p.id, database: db };
  const isRedis = redis(p.engine);
  const selected = active?.id === p.id && active.database === db;
  const [open, setOpen] = useState(db === p.database || selected);
  const objects = props.info.objects.get(db) ?? [];
  const [cursor, setCursor] = useState("");
  const [note, setNote] = useState("");
  const [pattern, setPattern] = useState("");
  const [glob, setGlob] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const token = useRef(0);
  function get(next = "") {
    const stamp = ++token.current;
    setBusy(true);
    setError("");
    api
      .run(p.id, {
        action: "objects",
        database: db,
        limit: 150,
        filter: glob,
        cursor: next,
      })
      .then((o) => {
        if (stamp !== token.current) return;
        update(p, (prev) => {
          const rows = prev.objects.get(db) ?? [];
          const merged = next
            ? [
                ...new Map(
                  [...rows, ...o.objects].map((v) => [v.name, v]),
                ).values(),
              ]
            : o.objects;
          return { ...prev, objects: new Map(prev.objects).set(db, merged) };
        });
        setCursor(o.cursor);
        setNote(o.message);
      })
      .catch((e) => {
        if (stamp === token.current) setError(String(e));
      })
      .finally(() => {
        if (stamp === token.current) setBusy(false);
      });
  }
  useLayoutEffect(() => {
    if (reveal || selected) setOpen(true);
  }, [reveal, selected]);
  useEffect(() => {
    if (open && visible) get();
    return () => {
      token.current++;
    };
  }, [open, visible, glob, revision, p, db]);
  // Keep expansion and the Redis pattern when an ancestor is collapsed,
  // but avoid rendering the potentially large object list until visible.
  if (!visible) return null;
  return (
    <div className={"branch" + (selected ? " active-db" : "")}>
      <div className="treeline">
        <button
          className="node"
          title={databaseLabel(p, db)}
          data-reveal={reveal && !reveal.object ? "" : undefined}
          aria-expanded={open}
          onClick={() => {
            setOpen(!open);
            if (!open) props.select(target);
          }}
        >
          <ChevronRight className={open ? "rotated" : ""} size={14} />
          <Database size={15} />
          <span className="ell">{databaseLabel(p, db)}</span>
          {busy && open ? (
            <Spinner />
          ) : (
            open &&
            !error && (
              <small>
                {objects.length}
                {cursor ? "+" : ""}
              </small>
            )
          )}
        </button>
        <div className="tree-tools">
          {isRedis && !p.readOnly && (
            <IconBtn title="키 추가" onClick={() => props.addKey(target)}>
              <Plus />
            </IconBtn>
          )}
          <IconBtn title={db + " 콘솔"} onClick={() => props.console(target)}>
            <SquareTerminal />
          </IconBtn>
          <IconBtn
            title="객체 새로고침"
            onClick={() => {
              setOpen(true);
              if (open) get();
            }}
          >
            <RefreshCw />
          </IconBtn>
        </div>
      </div>
      {open && (
        <div className="objects">
          {isRedis && (
            <form
              className="glob"
              onSubmit={(e) => {
                e.preventDefault();
                if (pattern === glob) get();
                else setGlob(pattern);
              }}
            >
              <input
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                placeholder="SCAN 패턴  session:*"
                aria-label="SCAN 패턴"
                spellCheck={false}
              />
              {(pattern || glob) && (
                <IconBtn
                  type="button"
                  title="패턴 초기화"
                  onClick={() => {
                    setPattern("");
                    setGlob("");
                  }}
                >
                  <X />
                </IconBtn>
              )}
              <button aria-label="키 검색">
                <Search size={13} />
              </button>
            </form>
          )}
          <ErrorBox error={error} />
          {note && <small>{note}</small>}
          {!busy && !error && !objects.length && (
            <small>{glob ? "패턴과 일치하는 키 없음" : "객체 없음"}</small>
          )}
          {objects.map((o) => {
            const isActive =
              selected &&
              active?.object?.name === o.name &&
              active?.object?.schema === o.schema;
            const title = label(o);
            const Icon = objectIcon(p, o);
            return (
              <button
                title={title}
                key={JSON.stringify([o.schema, o.name])}
                data-reveal={
                  reveal?.object?.schema === o.schema &&
                  reveal?.object?.name === o.name
                    ? ""
                    : undefined
                }
                className={"leaf " + (isActive ? "chosen" : "")}
                aria-current={isActive ? "page" : undefined}
                onClick={() => props.open({ ...target, object: o })}
              >
                <Icon size={14} />
                <span className="ell">{title}</span>
                {isRedis && <small>{o.kind}</small>}
              </button>
            );
          })}
          {cursor && (
            <button
              className="plain more-keys"
              disabled={busy}
              onClick={() => get(cursor)}
            >
              키 더 보기
            </button>
          )}
        </div>
      )}
    </div>
  );
}

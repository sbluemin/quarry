import { shortcut } from "./platform";
import {
  memo,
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
  LocateFixed,
  ChevronsDownUp,
  FolderPlus,
  Ellipsis,
  ArrowUpRight,
  Copy,
  FolderOpen,
} from "lucide-react";
import { snippetHit } from "./SearchPreview";
import { TreeMenu, type MenuAnchor } from "./TreeMenu";
import type { SourceSections } from "./useSections";
import { memberKey, type Member, type Section } from "./sections";
import {
  databaseLabel,
  SectionControls,
  TreeLabel,
  type SectionPopup,
  type SectionDraft,
} from "./SectionControls";
import { sectionItem, stepWithin, useSectionDrag } from "./sectionDrag";
import {
  api,
  copy,
  qualifiedName,
  engines,
  redis,
  type Profile,
  type Target,
  type Tab,
  type DbObject,
} from "./core";
import { Brand, IconBtn, Spinner } from "./ui";
import {
  connectionIssue,
  sameIssue,
  type ConnectionIssue,
} from "./connection-error";
import { TreeIssue } from "./TreeIssue";
import "./explorer.css";
import "./sections.css";

type Actions = {
  active?: Tab;
  select: (t: Target) => void;
  open: (t: Target) => void;
  console: (t: Target) => void;
  configure: (p: Profile) => void;
  addKey: (t: Target) => void;
  notify: (text: string) => void;
};
type ObjectPopup = MenuAnchor & {
  p: Profile;
  target: Target & { object: DbObject };
};

// Search saved names and metadata fetched by the tree this session. Never open a
// connection on a keystroke, and don't reuse metadata after a profile changes.
export type Catalog = { databases: string[]; objects: Map<string, DbObject[]> };
const empty: Catalog = { databases: [], objects: new Map() };
type Update = (p: Profile, change: (prev: Catalog) => Catalog) => void;
type Reveal = {
  p: Profile;
  db?: string;
  object?: DbObject;
};
type Hit = Reveal & {
  name: string;
  detail: string;
  section?: string;
  rank: number;
};
type LoadTarget = { p: Profile; db: string };
const label = (o: DbObject) =>
  (o.schema && o.schema !== "dbo" ? o.schema + "." : "") + o.name;
function objectIcon(p: Profile, o: DbObject) {
  if (redis(p.engine)) return KeyRound;
  if (o.kind === "view") return Eye;
  return p.engine === "mongodb" ? FileJson2 : Table2;
}

export function findMatches(
  profiles: Profile[],
  catalog: Map<Profile, Catalog>,
  query: string,
  sections: Section[],
  active?: Tab,
) {
  query = query.trim().toLowerCase();
  if (!query) return [];
  const hits: Hit[] = [];
  const terms = query.split(/\s+/);
  const folders = new Map<string, string[]>();
  const shortcuts = new Map<string, string[]>();
  for (const s of sections)
    for (const member of s.members) {
      const key = memberKey(member);
      if (sections.length > 1)
        folders.set(key, [...(folders.get(key) ?? []), s.name]);
      if (member.database)
        shortcuts.set(member.id, [
          ...(shortcuts.get(member.id) ?? []),
          member.database,
        ]);
    }
  for (const p of profiles) {
    const endpoint = engines[p.engine][0] + " · " + p.host + ":" + p.port;
    function add(name: string, detail: string, db?: string, object?: DbObject) {
      const pins = db
        ? (folders.get(memberKey({ id: p.id, database: db })) ?? [])
        : [];
      const owner = folders.get(memberKey({ id: p.id }))?.[0];
      const pin = pins.find((name) =>
        terms.some((term) => name.toLowerCase().includes(term)),
      );
      const section = pin ?? owner;
      if (section) detail += " · " + section;
      const lower = name.toLowerCase();
      let qualified = object?.schema === "dbo" ? "dbo." + lower : lower;
      if (object && db && (p.engine === "mysql" || p.engine === "mariadb")) {
        const prefix = db.toLowerCase() + ".";
        if (terms.some((term) => term.startsWith(prefix)))
          qualified = prefix + lower;
      }
      // A connection name on its own should not list all of its children.
      if (
        db &&
        !terms.some((term) => qualified.includes(term)) &&
        !(pin && !object)
      )
        return;
      const path = (
        (db ? [endpoint, owner, ...pins].join(" ") + " " : "") +
        detail +
        " " +
        qualified
      ).toLowerCase();
      if (!terms.every((term) => path.includes(term))) return;
      const rank =
        lower === query ||
        qualified === query ||
        (object && terms.includes(object.name.toLowerCase()))
          ? 0
          : lower.startsWith(query)
            ? 1
            : lower.includes(query)
              ? 2
              : 3;
      hits.push({ p, name, detail, section, db, object, rank });
    }
    add(p.name, endpoint);
    const info = catalog.get(p) ?? empty;
    for (const db of new Set([
      ...(p.database ? [p.database] : []),
      ...info.databases,
      ...info.objects.keys(),
      ...(shortcuts.get(p.id) ?? []),
    ])) {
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

// Offer known databases separately from real hits. An object name on its
// own must never pick the first server on the user's behalf.
function loadTargets(
  profiles: Profile[],
  catalog: Map<Profile, Catalog>,
  terms: string[],
) {
  const choices: LoadTarget[] = [];
  const sources = profiles.map((p) => ({
    p,
    label: [p.name, engines[p.engine][0], p.host + ":" + p.port]
      .join(" ")
      .toLowerCase(),
  }));
  const qualifiers = terms.filter(
    (term) =>
      term.length > 1 && sources.some(({ label }) => label.includes(term)),
  );
  for (const { p, label } of sources) {
    if (!qualifiers.every((term) => label.includes(term))) continue;
    const info = catalog.get(p);
    const qualified = p.engine === "mysql" || p.engine === "mariadb";
    const databases = new Set([p.database, ...(info?.databases ?? [])]);
    const requested = [...databases].filter((db) => {
      const name = db.toLowerCase();
      // "mysql orders" names a connection, not the mysql system database.
      return (
        name &&
        terms.some(
          (term) =>
            (term === name && term !== engines[p.engine][0].toLowerCase()) ||
            (qualified && term.startsWith(name + ".")),
        )
      );
    });
    if (
      !requested.length &&
      p.database &&
      (qualifiers.length || (terms.length === 1 && !terms[0].includes(".")))
    )
      requested.push(p.database);
    for (const db of requested)
      if (!info?.objects.has(db)) choices.push({ p, db });
  }
  return choices;
}

function SearchName({ name, terms }: { name: string; terms: string[] }) {
  const hit = snippetHit(name, terms);
  if (!hit) return <TreeLabel name={name} />;
  return (
    <span className="nav-name">
      <span className="ell">{name.slice(0, hit.start)}</span>
      <mark className="ell">{name.slice(hit.start, hit.end)}</mark>
      <span className="ell" dir="rtl">
        <bdi dir="ltr">{name.slice(hit.end)}</bdi>
      </span>
    </span>
  );
}

function consoleKey(e: React.KeyboardEvent) {
  return (
    e.altKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    e.key === "Enter" &&
    !e.nativeEvent.isComposing &&
    e.keyCode !== 229
  );
}

const navigable =
  "button.section-toggle, button.section-shortcut, button.node, button.leaf, button.showmore, button.more-keys:enabled";

function focusNode(node?: HTMLElement | null) {
  node?.focus({ preventScroll: true });
  node?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function keepCollapsedHeaderVisible(header: HTMLElement) {
  // A sticky header loses its pinned position when its children disappear.
  requestAnimationFrame(() => {
    if (header.getAttribute("aria-expanded") === "false")
      header.scrollIntoView({ block: "nearest", inline: "nearest" });
  });
}

function pageSize(container: HTMLElement | null, row?: HTMLElement | null) {
  if (!container || !row?.offsetHeight) return 1;
  const padding = parseFloat(getComputedStyle(container).scrollPaddingTop) || 0;
  return Math.max(
    1,
    Math.floor((container.clientHeight - padding) / row.offsetHeight) - 1,
  );
}

function treeKeys(e: React.KeyboardEvent<HTMLDivElement>) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const current = e.target as HTMLElement;
  if (!current.matches(navigable)) return;
  const branch = current.closest(".branch");
  const source = current.closest(".source");
  const section = current.closest<HTMLElement>("[data-bucket]");
  const parent = () =>
    Array.from(
      e.currentTarget.querySelectorAll<HTMLElement>(".section-heading"),
    )
      .find((el) => el.dataset.bucket === section?.dataset.bucket)
      ?.querySelector<HTMLElement>(".section-toggle");
  const expanded = current.getAttribute("aria-expanded");
  if (e.key === "ArrowLeft") {
    e.preventDefault();
    if (expanded === "true") current.click();
    else if (branch && !current.matches(".node"))
      focusNode(branch.querySelector(".node"));
    else if (current.matches(".section-toggle")) return;
    else if (!branch && section) focusNode(parent());
    else focusNode(source?.querySelector(".node"));
  } else if (e.key === "ArrowRight") {
    e.preventDefault();
    if (expanded === "false") current.click();
    else if (expanded === "true") {
      if (current.matches(".section-toggle")) {
        const next = section?.nextElementSibling;
        if (next && !next.matches(".section-heading"))
          focusNode(next.querySelector<HTMLElement>(".node,.section-shortcut"));
      } else if (branch)
        focusNode(
          branch.querySelector(".leaf") ?? branch.querySelector(".glob input"),
        );
      else focusNode(source?.querySelector(".branch:not([hidden]) .node"));
    }
  } else if (
    ["ArrowDown", "ArrowUp", "Home", "End", "PageUp", "PageDown"].includes(
      e.key,
    )
  ) {
    e.preventDefault();
    const nodes = [
      ...e.currentTarget.querySelectorAll<HTMLElement>(navigable),
    ].filter((n) => !n.closest("[hidden]"));
    const index = nodes.indexOf(current);
    const step = e.key.startsWith("Page")
      ? pageSize(e.currentTarget, current)
      : 1;
    if (e.key === "Home") {
      e.currentTarget.scrollTop = 0;
      focusNode(nodes[0]);
    } else if (e.key === "End") focusNode(nodes.at(-1));
    else {
      const next = index + (e.key.endsWith("Down") ? step : -step);
      focusNode(nodes[Math.min(nodes.length - 1, Math.max(0, next))]);
    }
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
    searchRequest: number;
    searchText?: string;
    metadata: ReturnType<typeof useExplorerCatalog>;
    profiles: Profile[];
    add: (section?: string) => void;
    groups: SourceSections;
    revisions: ReadonlyMap<string, number>;
    expand: string;
  },
) {
  const [search, setSearch] = useState("");
  const { groups } = props;
  const { sections } = groups;
  const organized = sections.length > 1;
  const profileMap = useMemo(
    () => new Map(props.profiles.map((p) => [p.id, p])),
    [props.profiles],
  );
  const [popup, showMenu] = useState<SectionPopup>();
  const [objectMenu, showObjectMenu] = useState<ObjectPopup>();
  const [edit, showEditor] = useState<SectionDraft>();
  const drag = useSectionDrag(groups);
  function organize(trigger: HTMLElement, x?: number, y?: number) {
    const item = sectionItem(trigger, groups);
    if (!item || !item.target.id) return;
    const rect = trigger.getBoundingClientRect();
    showMenu({
      // The overflow button disappears when the pointer or focus moves to
      // the menu. Return to the stable row, where arrow navigation works.
      trigger:
        item.row.querySelector<HTMLElement>(
          ".node,.section-toggle,.section-shortcut",
        ) ?? trigger,
      target: item.target,
      pinSection: item.row.classList.contains("shortcut-row")
        ? item.section.id
        : undefined,
      x: x ?? rect.left,
      y: y ?? rect.bottom,
    });
  }
  const [rev, setRev] = useState(0);
  const { catalog, update } = props.metadata;
  const [reveal, setReveal] = useState<Reveal>();
  const [expanded, setExpanded] = useState(new Set<string>());
  const [lookup, setLookup] = useState<LoadTarget & { failed?: boolean }>();
  const [cursor, setCursor] = useState<number>();
  const input = useRef<HTMLInputElement>(null);
  const tree = useRef<HTMLDivElement>(null);
  const placement = useRef<{ id: string; member?: Member } | null>(null);
  function showPlacement(id: string, member?: Member) {
    placement.current = { id, member };
  }
  // Apply the move as soon as the menu or native dialog unmounts. A later
  // frame could steal focus from a shortcut the user already navigated to.
  useLayoutEffect(() => {
    if (!placement.current) return;
    const { id, member } = placement.current;
    placement.current = null;
    const root = tree.current;
    if (!root?.clientHeight) return;
    const rows = Array.from(
      root.querySelectorAll<HTMLElement>("[data-organize]"),
    ).filter((row) => row.dataset.bucket === id);
    const heading = rows.find((row) =>
      row.classList.contains("section-heading"),
    );
    const target =
      member &&
      rows.find(
        (row) =>
          row.classList.contains(
            member.database ? "shortcut-row" : "source-row",
          ) &&
          row.dataset.profile === member.id &&
          row.dataset.db === member.database &&
          row.clientHeight,
      );
    const row = target ?? heading;
    if (!row) return;
    row.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    const bounds = root.getBoundingClientRect();
    const rect = row.getBoundingClientRect();
    const title = heading?.getBoundingClientRect().top;
    const top =
      title !== undefined && rect.bottom - title <= bounds.height
        ? title
        : rect.top;
    if (top < bounds.top) root.scrollTop += top - bounds.top;
    else {
      let bottom = rect.bottom;
      if (!target && heading) {
        for (const next of rows.slice(1, 5)) {
          if (!next.clientHeight) continue;
          const end = next.getBoundingClientRect().bottom;
          if (end - top > bounds.height) break;
          bottom = Math.max(end, bottom);
        }
      }
      if (bottom > bounds.bottom) root.scrollTop += bottom - bounds.bottom;
    }
  });
  const results = useRef<HTMLDivElement>(null);
  const query = search.trim();
  const checked =
    lookup && profileMap.get(lookup.p.id) === lookup.p ? lookup : undefined;
  const matches = useMemo(() => {
    // A late response from a different source must not replace the DB
    // explicitly chosen in this search.
    const hits = findMatches(
      checked ? [checked.p] : props.profiles,
      catalog,
      query,
      sections,
      props.active,
    );
    return checked ? hits.filter((hit) => hit.db === checked.db) : hits;
  }, [props.profiles, catalog, query, sections, props.active, checked]);
  const terms = query.toLowerCase().split(/\s+/);
  const loading =
    checked &&
    !checked.failed &&
    !catalog.get(checked.p)?.objects.has(checked.db);
  const targets =
    query && !matches.length && !checked
      ? loadTargets(props.profiles, catalog, terms)
      : [];
  const options: (Hit | LoadTarget)[] = matches.length ? matches : targets;
  const total = options.length;
  const duplicates = useMemo(() => {
    const seen = new Set<string>(),
      repeated = new Set<string>();
    for (const p of props.profiles) {
      if (seen.has(p.name)) repeated.add(p.name);
      seen.add(p.name);
    }
    return repeated;
  }, [props.profiles]);
  const count = Math.min(100, total);
  const initial =
    matches.length || (targets.length === 1 && terms.length > 1) ? 0 : -1;
  const position = Math.min(cursor ?? initial, count - 1);
  const selected = matches[position];

  const expand = useCallback((id: string, open: boolean) => {
    setExpanded((prev) => {
      if (prev.has(id) === open) return prev;
      const next = new Set(prev);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });
  }, []);

  useLayoutEffect(() => {
    const id = props.expand || props.active?.id;
    if (id) expand(id, true);
  }, [props.expand, props.active?.uid, expand]);

  useLayoutEffect(() => {
    results.current
      ?.querySelector('[aria-selected="true"]')
      ?.scrollIntoView({ block: "nearest" });
  }, [query, position]);
  useLayoutEffect(() => {
    if (!reveal) return;
    // Give collapsed ancestors a layout pass to open before focusing the hit.
    const frame = requestAnimationFrame(() => {
      // Redis SCAN filters and deleted objects can hide the active leaf.
      // Focus the nearest visible parent without changing the user's filter.
      const path = tree.current?.querySelectorAll<HTMLElement>("[data-reveal]");
      if (path?.length) focusNode(path[path.length - 1]);
      setReveal(undefined);
    });
    return () => cancelAnimationFrame(frame);
  }, [reveal]);

  // Wait for the sidebar to be visible, but never select newly typed text
  // in a later frame. A pending jump to an earlier hit is now obsolete.
  const handled = useRef(0);
  useLayoutEffect(() => {
    if (handled.current === props.searchRequest) return;
    setReveal(undefined);
    if (props.searchText !== undefined) {
      setLookup(undefined);
      setCursor(undefined);
      if (props.searchText !== search) {
        setSearch(props.searchText);
        return;
      }
    }
    handled.current = props.searchRequest;
    input.current?.focus();
    input.current?.select();
  }, [props.searchRequest, props.searchText, search]);

  function reset() {
    setSearch("");
    setLookup(undefined);
    setCursor(undefined);
    input.current?.focus();
  }
  function load(target: LoadTarget) {
    groups.expand(target.p.id);
    expand(target.p.id, true);
    setLookup(target);
    setCursor(undefined);
    input.current?.focus();
  }
  function choose(hit: Reveal, action: "open" | "locate" | "console" = "open") {
    const target = {
      id: hit.p.id,
      database: hit.db ?? sourceTarget(hit.p, props.active).database,
      object: hit.object,
    };
    reset();
    groups.expand(hit.p.id);
    expand(hit.p.id, true);
    if (action === "console") {
      setReveal(undefined);
      props.console(target);
      return;
    }
    setReveal(hit);
    if (hit.object && action === "open") props.open(target);
    else props.select(target);
  }
  function locateCurrent() {
    const tab = props.active;
    const p = props.profiles.find((item) => item.id === tab?.id);
    if (p && tab) choose({ p, db: tab.database, object: tab.object }, "locate");
  }
  function searchKeys(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") {
      e.preventDefault();
      if (search) reset();
      else if (props.profiles.length) {
        const visible = Array.from(
          tree.current?.querySelectorAll<HTMLElement>(navigable) ?? [],
        ).filter((row) => !row.closest("[hidden]"));
        focusNode(
          visible.find((row) => row.matches(".leaf.chosen")) ??
            visible.find((row) => row.matches(".active-db .node")) ??
            visible.find((row) =>
              row.matches(
                ".active-source .node, .section-toggle:has(.section-current)",
              ),
            ) ??
            visible[0],
        );
      } else input.current?.blur();
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (e.repeat) return;
      if (selected) choose(selected, consoleKey(e) ? "console" : "open");
      else if (!e.altKey && !e.metaKey && !e.ctrlKey && targets[position])
        load(targets[position]);
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (count)
        setCursor(
          e.key === "ArrowDown"
            ? (position + 1) % count
            : position <= 0
              ? count - 1
              : position - 1,
        );
      else if (!query) {
        const rows = tree.current?.querySelectorAll<HTMLElement>(navigable);
        if (rows?.length)
          focusNode(
            e.key === "ArrowDown"
              ? rows[0]
              : [...rows].findLast((n) => !n.closest("[hidden]")),
          );
      }
    } else if (count && (e.key === "PageDown" || e.key === "PageUp")) {
      e.preventDefault();
      const step = pageSize(
        results.current,
        results.current?.querySelector("button"),
      );
      setCursor(
        Math.min(
          count - 1,
          Math.max(0, position + (e.key === "PageDown" ? step : -step)),
        ),
      );
    } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      input.current?.select();
    }
  }

  return (
    <>
      <div className="section-title explorer-title">
        <h2>데이터 소스</h2>
        <span className="spacer" />
        {props.profiles.length > 0 && (
          <>
            <IconBtn
              title="현재 탭 위치 찾기"
              onClick={locateCurrent}
              disabled={!props.active}
            >
              <LocateFixed />
            </IconBtn>
            <IconBtn
              title="모두 접기"
              disabled={
                !props.profiles.some((p) => expanded.has(p.id)) &&
                !(
                  organized &&
                  sections.some((s) => !s.collapsed && s.members.length)
                )
              }
              onClick={() => {
                setReveal(undefined);
                setExpanded(new Set());
                if (organized)
                  groups.update(
                    sections.map((s) => ({ ...s, collapsed: true })),
                  );
                setSearch("");
                setCursor(undefined);
                setLookup(undefined);
                tree.current?.scrollTo(0, 0);
              }}
            >
              <ChevronsDownUp />
            </IconBtn>
          </>
        )}
        <IconBtn title="목록 새로고침" onClick={() => setRev((x) => x + 1)}>
          <RefreshCw />
        </IconBtn>
        <IconBtn
          title="섹션 추가"
          onClick={(e) => {
            e.currentTarget.focus();
            showEditor({});
          }}
        >
          <FolderPlus />
        </IconBtn>
        <IconBtn title="연결 추가" onClick={() => props.add()}>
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
            setCursor(undefined);
            setLookup(undefined);
          }}
          onKeyDown={searchKeys}
        />
        {search ? (
          <IconBtn title="검색 지우기" onClick={reset}>
            <X />
          </IconBtn>
        ) : (
          <kbd>{shortcut("⌘ K")}</kbd>
        )}
      </div>
      <div className="nav-search-pane" hidden={!query}>
        <div className="nav-scope" role="status">
          {matches.length ? (
            <>
              검색 결과 <strong>{matches.length.toLocaleString()}건</strong>
            </>
          ) : targets.length && terms.length > 1 ? (
            <>
              객체 목록 불러오기 <strong>{targets.length}개 DB</strong>
            </>
          ) : loading ? (
            <>
              <Spinner /> 목록 불러오는 중…
            </>
          ) : checked?.failed ? (
            "목록을 불러오지 못했습니다"
          ) : (
            "검색 결과가 없습니다"
          )}
        </div>
        {!!targets.length && terms.length === 1 && (
          <div className="nav-load-title">DB를 선택해 목록 불러오기</div>
        )}
        <div
          id="nav-matches"
          ref={results}
          role="listbox"
          aria-label="검색 결과"
        >
          {options.slice(0, count).map((item, i) => {
            const { p, db } = item;
            const loadable = !("name" in item);
            const name = loadable ? p.name : item.name;
            const endpoint = p.host + ":" + p.port;
            const path = loadable
              ? [databaseLabel(p, item.db), endpoint]
              : db
                ? [
                    p.name,
                    item.object && databaseLabel(p, db),
                    duplicates.has(p.name) && endpoint,
                    item.section,
                  ].filter((s): s is string => !!s)
                : [item.detail];
            const title = [name, ...path].join(" · ");
            const Icon =
              loadable && i === position
                ? CornerDownLeft
                : !loadable && item.object
                  ? objectIcon(p, item.object)
                  : Database;
            return (
              <button
                key={i}
                className="nav-hit"
                role="option"
                tabIndex={-1}
                id={"nav-hit-" + i}
                title={title}
                aria-label={loadable ? title + " 목록 불러오기" : title}
                aria-selected={i === position}
                onClick={(e) =>
                  loadable
                    ? load(item)
                    : choose(item, e.altKey ? "console" : "open")
                }
              >
                <Brand engine={p.engine} size={18} />
                <span>
                  <b>
                    <SearchName name={name} terms={terms} />
                  </b>
                  <small>
                    {path.map((part, index) => (
                      <span key={index}>
                        <TreeLabel name={part} title={null} />
                      </span>
                    ))}
                  </small>
                </span>
                {db && <Icon size={14} />}
              </button>
            );
          })}
        </div>
        {!count && (
          <div className="nav-empty">
            {checked ? (
              <>
                <strong>{checked.p.name}</strong>
                <small>{databaseLabel(checked.p, checked.db)}</small>
                {!loading && (
                  <button onClick={() => choose(checked, "locate")}>
                    <LocateFixed size={14} /> DB 위치 보기
                  </button>
                )}
              </>
            ) : (
              <>
                <SearchX size={22} />
                <small>연결과 DB를 펼쳐 목록을 불러오세요.</small>
                <button onClick={reset}>목록으로 돌아가기</button>
              </>
            )}
          </div>
        )}
        {total > count && (
          <small className="nav-limit">
            상위 {count}건 표시 · 검색어를 좁혀 보세요.
          </small>
        )}
        <div className="nav-keys">
          {!!count && (
            <span>
              <kbd>↑ ↓</kbd> 이동
            </span>
          )}
          {selected ? (
            <>
              <button className="plain" onClick={() => choose(selected)}>
                <kbd>{shortcut("↵")}</kbd> 열기
              </button>
              <button
                className="plain"
                onClick={() => choose(selected, "console")}
              >
                <kbd>{shortcut("⌥↵")}</kbd> 콘솔
              </button>
            </>
          ) : (
            <>
              {!!count && (
                <span>
                  <kbd>{shortcut("↵")}</kbd> 불러오기
                </span>
              )}
              <span>
                <kbd>Esc</kbd> 닫기
              </span>
            </>
          )}
        </div>
      </div>
      <div
        className="tree source-tree"
        data-organized={organized}
        hidden={!!query}
        ref={tree}
        onPointerDown={drag}
        onClick={(e) => {
          const action = (e.target as HTMLElement).closest<HTMLElement>(
            "[data-arrange]",
          );
          if (action) organize(action);
        }}
        onContextMenu={(e) => {
          const row = (e.target as HTMLElement).closest<HTMLElement>(
            "[data-organize]",
          );
          const button = row?.querySelector<HTMLElement>(
            ".node,.section-toggle,.section-shortcut",
          );
          if (!button) return;
          e.preventDefault();
          organize(button, e.clientX, e.clientY);
        }}
        onKeyDown={(e) => {
          const node = e.target as HTMLElement;
          if (consoleKey(e) && node.matches(".node,.section-shortcut")) {
            const item = sectionItem(node, groups)?.target;
            if (item && !("members" in item)) {
              const p = profileMap.get(item.id);
              if (!p) return;
              e.preventDefault();
              props.console(
                item.database
                  ? { id: item.id, database: item.database }
                  : sourceTarget(p, props.active),
              );
              return;
            }
          }
          if (e.key === "ContextMenu" || (e.key === "F10" && e.shiftKey)) {
            e.preventDefault();
            organize(node);
            return;
          }
          if (e.altKey && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
            const item = sectionItem(node, groups);
            if (item) {
              e.preventDefault();
              stepWithin(groups, item, e.key === "ArrowUp" ? -1 : 1);
              requestAnimationFrame(() => focusNode(node));
            }
            return;
          }
          treeKeys(e);
        }}
      >
        {/* One flat set of keys preserves open databases and Redis scan state
            when sources change sections or move through the list. */}
        {sections.flatMap((section) => {
          const { id, name, members, collapsed } = section;
          const active = props.active?.id;
          const selected = members.some((m) => m.id === active && !m.database);
          const header =
            organized && (members.length || id) ? (
              <div
                className="section-heading treeline"
                key={"group-" + id}
                data-organize=""
                data-bucket={id}
              >
                <button
                  className="section-toggle"
                  aria-label={name}
                  aria-description={
                    members.length +
                    "개" +
                    (collapsed && selected ? " · 현재 탭 포함" : "")
                  }
                  aria-expanded={!collapsed}
                  title={name + " · " + members.length + "개"}
                  onClick={() =>
                    groups.update(
                      sections.map((s) =>
                        s === section ? { ...s, collapsed: !collapsed } : s,
                      ),
                    )
                  }
                >
                  <ChevronRight
                    className={collapsed ? "" : "rotated"}
                    size={14}
                  />
                  <TreeLabel name={name} />
                  <small>{members.length}</small>
                  {collapsed && selected && (
                    <i aria-hidden="true" className="section-current" />
                  )}
                </button>
                {id && (
                  <div className="tree-tools">
                    <IconBtn title={name + " 섹션 메뉴"} data-arrange="">
                      <Ellipsis />
                    </IconBtn>
                  </div>
                )}
              </div>
            ) : null;
          return [
            header,
            ...members.map((member) => {
              const p = profileMap.get(member.id)!;
              const db = member.database;
              if (db)
                return (
                  <div
                    key={JSON.stringify(["pin", id, memberKey(member)])}
                    className="treeline shortcut-row"
                    hidden={collapsed}
                    data-organize=""
                    data-profile={p.id}
                    data-bucket={id}
                    data-db={db}
                  >
                    <button
                      className="section-shortcut"
                      aria-label={databaseLabel(p, db) + " " + p.name}
                      title={
                        p.name + " · " + databaseLabel(p, db) + " 바로가기"
                      }
                      onClick={() => choose({ p, db }, "locate")}
                    >
                      <ArrowUpRight size={13} />
                      <Brand engine={p.engine} size={15} />
                      <span className="shortcut-label">
                        <TreeLabel name={databaseLabel(p, db)} />
                        <small>
                          <TreeLabel name={p.name} />
                        </small>
                      </span>
                    </button>
                    <div className="tree-tools">
                      <IconBtn
                        title={databaseLabel(p, db) + " 바로가기 메뉴"}
                        data-arrange=""
                      >
                        <Ellipsis />
                      </IconBtn>
                    </div>
                  </div>
                );
              return (
                <Source
                  {...props}
                  showObjectMenu={showObjectMenu}
                  key={JSON.stringify(p)}
                  p={p}
                  selected={p.id === (props.active?.id ?? props.expand)}
                  section={id}
                  collapsed={collapsed}
                  expanded={!collapsed && expanded.has(p.id)}
                  toggle={expand}
                  revision={
                    rev + (props.revisions.get(memberKey({ id: p.id })) ?? 0)
                  }
                  info={catalog.get(p) ?? empty}
                  update={update}
                  reveal={
                    reveal?.p === p
                      ? reveal
                      : loading && checked.p === p
                        ? checked
                        : undefined
                  }
                  lookupFailed={
                    loading && checked.p === p
                      ? () =>
                          setLookup((prev) =>
                            prev === checked ? { ...prev, failed: true } : prev,
                          )
                      : undefined
                  }
                />
              );
            }),
          ];
        })}
        {!props.profiles.length && !organized && (
          <p className="tree-empty">저장된 연결이 없습니다.</p>
        )}
      </div>
      <SectionControls
        groups={groups}
        catalog={catalog}
        reveal={showPlacement}
        profiles={props.profiles}
        add={props.add}
        configure={props.configure}
        openConsole={(p, database) =>
          props.console(
            database ? { id: p.id, database } : sourceTarget(p, props.active),
          )
        }
        menu={popup}
        edit={edit}
        showMenu={showMenu}
        showEditor={showEditor}
      />
      {objectMenu && (
        <TreeMenu
          menu={objectMenu}
          title={objectMenu.target.object.name}
          close={() => {
            showObjectMenu(undefined);
            objectMenu.trigger.focus({ preventScroll: true });
          }}
        >
          <strong className="ell" title={objectMenu.target.object.name}>
            {objectMenu.target.object.name}
          </strong>
          <button role="menuitem" onClick={() => props.open(objectMenu.target)}>
            <FolderOpen /> 열기
          </button>
          <button
            role="menuitem"
            onClick={() => props.console(objectMenu.target)}
          >
            <SquareTerminal /> 새 콘솔에서 열기
            <kbd aria-hidden="true">{shortcut("⌥↵")}</kbd>
          </button>
          <div role="separator" />
          <button
            role="menuitem"
            onClick={() => copy(objectMenu.target.object.name, props.notify)}
          >
            <Copy /> {redis(objectMenu.p.engine) ? "키 이름 복사" : "이름 복사"}{" "}
            <kbd>{shortcut("⌘ C")}</kbd>
          </button>
          {!redis(objectMenu.p.engine) && (
            <button
              role="menuitem"
              onClick={() =>
                copy(
                  qualifiedName(
                    objectMenu.p.engine,
                    objectMenu.target.database,
                    objectMenu.target.object,
                  ),
                  props.notify,
                )
              }
            >
              <Copy /> 전체 이름 복사
            </button>
          )}
        </TreeMenu>
      )}
    </>
  );
}

function sourceTarget(p: Profile, active?: Tab) {
  return {
    id: p.id,
    database: active?.id === p.id ? active.database : p.database,
  };
}

type SourceProps = Actions & {
  showObjectMenu: (menu: ObjectPopup) => void;
  section: string;
  collapsed: boolean;
  selected: boolean;
  p: Profile;
  revision: number;
  revisions: ReadonlyMap<string, number>;
  info: Catalog;
  update: Update;
  expanded: boolean;
  toggle: (id: string, open: boolean) => void;
  reveal?: Reveal;
  lookupFailed?: () => void;
};
// A collapsed row keeps its last error, but never across a profile change
// or a new metadata request.
function useLoadIssue(p: Profile, revision: number) {
  const [failure, setFailure] = useState<{
    p: Profile;
    revision: number;
    issue: ConnectionIssue;
  }>();
  const error =
    failure?.p === p && failure.revision === revision
      ? failure.issue
      : undefined;
  const report = useCallback(
    (reason?: unknown) => {
      setFailure(
        reason === undefined
          ? undefined
          : { p, revision, issue: connectionIssue(String(reason)) },
      );
    },
    [p, revision],
  );
  return [error, report] as const;
}

// Keep a hidden tree of potentially thousands of objects out of search renders.
const Source = memo(function Source(props: SourceProps) {
  const {
    p,
    active,
    console: openConsole,
    reveal,
    info,
    update,
    revision,
    expanded: open,
  } = props;
  const [all, setAll] = useState(!p.database);
  const [busy, setBusy] = useState(false);
  const [retryIssue, retry] = useState<ConnectionIssue>();
  const [error, report] = useLoadIssue(p, revision);
  const selected = props.selected;
  const target = sourceTarget(p, active);
  const current = target.database;
  const loaded = useRef<{ p: Profile; revision: number } | null>(null);
  useLayoutEffect(() => {
    if (reveal?.db && reveal.db !== p.database && reveal.db !== current)
      setAll(true);
  }, [p.database, current, reveal]);
  useEffect(() => {
    if (!open) return;
    if (loaded.current?.p === p && loaded.current.revision === revision) return;
    let live = true;
    setBusy(true);
    api
      .run(p.id, { action: "databases" })
      .then((o) => {
        if (!live) return;
        report();
        loaded.current = { p, revision };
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
        if (live) report(e);
      })
      .finally(() => {
        if (live) setBusy(false);
      });
    return () => {
      live = false;
    };
  }, [open, p, revision, update, report, retryIssue]);
  const tooltip =
    p.name + " · " + p.host + ":" + p.port + (p.readOnly ? " · 읽기 전용" : "");
  const dbNames = [
    ...new Set([p.database, current, ...info.databases].filter(Boolean)),
  ];
  const shown = new Set(
    dbNames.filter((n) => all || n === p.database || n === current),
  );
  return (
    <div
      className="source"
      hidden={props.collapsed}
      data-section={props.section}
    >
      <div
        data-organize=""
        data-bucket={props.section}
        data-profile={p.id}
        className={"treeline source-row" + (selected ? " active-source" : "")}
      >
        <button
          className="node"
          data-reveal={reveal ? "" : undefined}
          title={tooltip}
          aria-label={p.name}
          aria-description={error && (error.title || "DB 목록 조회 실패")}
          aria-expanded={open}
          onClick={(e) => {
            props.toggle(p.id, !open);
            if (open) keepCollapsedHeaderVisible(e.currentTarget);
            else props.select(target);
          }}
        >
          <ChevronRight className={open ? "rotated" : ""} size={14} />
          <Brand engine={p.engine} />
          <TreeLabel name={p.name} title={tooltip} />
          {p.readOnly && <LockKeyhole size={12} />}
          {busy && open ? <Spinner /> : open && !error && <i className="dot" />}
        </button>
        {error && !(busy && open) && (
          <TreeIssue
            profile={p}
            issue={error}
            notify={props.notify}
            configure={props.configure}
            retry={() => {
              setBusy(true);
              if (open) retry(error);
              else props.toggle(p.id, true);
            }}
          />
        )}
        <div className="tree-tools">
          <IconBtn title={p.name + " 콘솔"} onClick={() => openConsole(target)}>
            <SquareTerminal />
          </IconBtn>
          <IconBtn title={p.name + " 설정"} onClick={() => props.configure(p)}>
            <Settings2 />
          </IconBtn>
          <IconBtn
            title={p.name + " 연결 메뉴"}
            className="arrange"
            data-arrange=""
          >
            <Ellipsis />
          </IconBtn>
        </div>
      </div>
      <div hidden={!open}>
        {dbNames
          .filter((db) => shown.has(db) || info.objects.has(db))
          .map((db) => (
            <Branch
              {...props}
              revision={
                revision +
                (props.revisions.get(memberKey({ id: p.id, database: db })) ??
                  0)
              }
              db={db}
              key={db}
              checking={busy}
              parentIssue={error}
              parentRetry={retryIssue}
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
});
function Branch(
  props: SourceProps & {
    db: string;
    visible: boolean;
    checking: boolean;
    parentIssue?: ConnectionIssue;
    parentRetry?: ConnectionIssue;
  },
) {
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
  const pending = pattern !== glob;
  const [busy, setBusy] = useState(false);
  const [error, report] = useLoadIssue(p, revision);
  // Listing databases and their objects runs concurrently. Allow access to a
  // known database even if listing the others is forbidden.
  const localIssue =
    !props.checking &&
    error &&
    (!props.parentIssue || !sameIssue(props.parentIssue, error))
      ? error
      : undefined;
  const token = useRef(0);
  // Collapsing or relocating must not discard additional Redis SCAN pages.
  // A refresh, profile change, applied pattern or write invalidates this snapshot.
  const loaded = useRef<{ p: Profile; revision: number; glob: string } | null>(
    null,
  );
  // A SCAN cursor and its keys belong to a single pattern. Changing it must
  // invalidate the tree and the search catalog even if the new request fails.
  function applyPattern(value: string) {
    if (value === glob) return;
    token.current++;
    loaded.current = null;
    setCursor("");
    setNote("");
    report();
    update(p, (prev) => ({
      ...prev,
      objects: new Map(prev.objects).set(db, []),
    }));
    setGlob(value);
  }
  function get(next = "") {
    const stamp = ++token.current;
    loaded.current = null;
    setBusy(true);
    report();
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
        loaded.current = { p, revision, glob };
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
        if (stamp === token.current) report(e);
      })
      .finally(() => {
        if (stamp === token.current) setBusy(false);
      });
  }
  useLayoutEffect(() => {
    if (reveal || selected) setOpen(true);
  }, [reveal, selected]);
  useEffect(() => {
    if (!open || !visible) return;
    const cached = loaded.current;
    if (cached?.p !== p || cached.revision !== revision || cached.glob !== glob)
      get();
    return () => {
      token.current++;
    };
  }, [open, visible, glob, revision, p, db]);
  // A single marker can stand for several failed requests. Retry only
  // those hidden behind it, preserving loaded branches and SCAN cursors.
  useEffect(() => {
    if (!props.parentRetry || !error || !sameIssue(props.parentRetry, error))
      return;
    if (open && visible) get();
    else report(); // An unloaded branch will fetch when it becomes visible.
  }, [props.parentRetry]);
  useEffect(() => {
    if (reveal && open && visible && !busy && error) props.lookupFailed?.();
  }, [reveal, open, visible, busy, error, props.lookupFailed]);
  // Keep expansion and the Redis pattern when an ancestor is collapsed,
  // but avoid rendering the potentially large object list until visible.
  if (!visible) return null;
  return (
    <div className={"branch" + (selected ? " active-db" : "")}>
      <div
        className="treeline"
        data-organize=""
        data-bucket={props.section}
        data-db={db}
        data-profile={p.id}
      >
        <button
          className="node"
          title={databaseLabel(p, db)}
          aria-label={databaseLabel(p, db)}
          aria-description={
            localIssue
              ? localIssue.title || "객체 목록 조회 실패"
              : open && !busy && !error
                ? objects.length + (cursor ? "개 이상" : "개")
                : undefined
          }
          data-reveal={reveal ? "" : undefined}
          aria-expanded={open}
          onClick={(e) => {
            setOpen(!open);
            if (open) keepCollapsedHeaderVisible(e.currentTarget);
            else props.select(target);
          }}
        >
          <ChevronRight className={open ? "rotated" : ""} size={14} />
          <Database size={15} />
          <TreeLabel name={databaseLabel(p, db)} />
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
        {localIssue && (
          <TreeIssue
            profile={p}
            issue={localIssue}
            database={databaseLabel(p, db)}
            notify={props.notify}
            configure={props.configure}
            retry={() => (open ? get() : setOpen(true))}
          />
        )}
        <div className="tree-tools">
          {isRedis && !p.readOnly && (
            <IconBtn title="키 추가" onClick={() => props.addKey(target)}>
              <Plus />
            </IconBtn>
          )}
          <IconBtn
            className="db-console"
            title={db + " 콘솔"}
            onClick={() => props.console(target)}
          >
            <SquareTerminal />
          </IconBtn>
          <IconBtn
            title={databaseLabel(p, db) + " 메뉴"}
            data-arrange=""
            className="arrange"
          >
            <Ellipsis />
          </IconBtn>
          <IconBtn
            className="db-refresh"
            title="객체 새로고침"
            onClick={() => {
              if (open) get();
              else {
                loaded.current = null;
                setOpen(true);
              }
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
                else applyPattern(pattern);
              }}
            >
              <input
                value={pattern}
                onChange={(e) => setPattern(e.target.value)}
                onKeyDown={(e) => {
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  if (e.key === "Escape" && pending) {
                    e.preventDefault();
                    e.stopPropagation();
                    setPattern(glob);
                  }
                }}
                placeholder="SCAN 패턴  session:*"
                aria-label="SCAN 패턴"
                aria-description={
                  pending ? "미적용 · Enter 적용 · Esc 복원" : undefined
                }
                spellCheck={false}
              />
              {(pattern || glob) && (
                <IconBtn
                  type="button"
                  title="패턴 초기화"
                  onClick={() => {
                    setPattern("");
                    applyPattern("");
                  }}
                >
                  <X />
                </IconBtn>
              )}
              <button aria-label="키 검색" title="키 검색 (Enter)">
                {pending ? <CornerDownLeft size={13} /> : <Search size={13} />}
              </button>
            </form>
          )}
          {isRedis && pending && (
            <small className="pattern-pending" role="status">
              <span>미적용</span> Enter 적용 · Esc 복원
            </small>
          )}
          {note && <small>{note}</small>}
          {!busy && !error && !objects.length && (
            <small>
              {cursor
                ? "아직 일치하는 키 없음"
                : glob
                  ? "패턴과 일치하는 키 없음"
                  : "객체 없음"}
            </small>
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
                onContextMenu={(e) => {
                  e.preventDefault();
                  props.showObjectMenu({
                    p,
                    trigger: e.currentTarget,
                    target: { ...target, object: o },
                    x: e.clientX,
                    y: e.clientY,
                  });
                }}
                onKeyDown={(e) => {
                  if (consoleKey(e)) {
                    e.preventDefault();
                    props.console({ ...target, object: o });
                  } else if (
                    (e.metaKey || e.ctrlKey) &&
                    !e.altKey &&
                    !e.shiftKey &&
                    e.key.toLowerCase() === "c"
                  ) {
                    e.preventDefault();
                    e.stopPropagation();
                    void copy(o.name, props.notify);
                  } else if (
                    e.key === "ContextMenu" ||
                    (e.shiftKey && e.key === "F10")
                  ) {
                    e.preventDefault();
                    e.stopPropagation();
                    const rect = e.currentTarget.getBoundingClientRect();
                    props.showObjectMenu({
                      p,
                      trigger: e.currentTarget,
                      target: { ...target, object: o },
                      x: rect.left,
                      y: rect.bottom,
                    });
                  }
                }}
              >
                <Icon size={14} />
                {title.length > 18 ? (
                  <TreeLabel name={title} title={null} />
                ) : (
                  <span className="ell">{title}</span>
                )}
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

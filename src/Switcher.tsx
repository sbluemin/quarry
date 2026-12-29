import { shortcut } from "./platform";
import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  type LucideIcon,
  Bookmark,
  Pin,
  FileJson2,
  Eye,
  KeyRound,
  Search,
  SquareTerminal,
  Table2,
} from "lucide-react";
import { Brand, Modal } from "./ui";
import { currentSnapshot } from "./queryHistory";
import { snippetHit, snippetPreview, type TextHit } from "./SearchPreview";
import {
  objectKey,
  type Profile,
  type ConsoleDraft,
  type Tab,
  type Snippet,
  type Target,
  type Engine,
  type DbObject,
  redis,
  engines,
  sql,
} from "./core";
import { hasMember, type Section } from "./sections";
import { findMatches, type Catalog } from "./Explorer";
import { databaseLabel } from "./SectionControls";

export function TabIcon({ t, p }: { t: Tab; p?: Profile }) {
  const Icon = !t.object
    ? SquareTerminal
    : p && redis(p.engine)
      ? KeyRound
      : p?.engine === "mongodb"
        ? FileJson2
        : Table2;
  return <Icon size={15} />;
}

type Entry = {
  title: string;
  detail: string;
  engine?: Engine;
  endpoint?: string;
  status?: string;
  group: string;
  shortcut?: string;
  icon?: LucideIcon;
  tab?: Tab;
  query?: string;
  bodyTerms?: string[];
  snapshotOf?: string;
  p?: Profile;
  prepare?: () => void;
  run: (hit?: TextHit) => void;
};
export function Switcher({
  tabs,
  profiles,
  catalog,
  browse,
  console: prepare,
  searchTree,
  drafts,
  profile,
  folders,
  active,
  dirty,
  saved,
  open,
  select,
  actions,
  close,
}: {
  tabs: Tab[];
  profiles: Profile[];
  catalog: Map<Profile, Catalog>;
  browse: (target: Target) => void;
  console: (target: Target) => void;
  searchTree: (text: string) => void;
  drafts: ReadonlyMap<string, ConsoleDraft>;
  folders: Section[];
  profile: (id: string) => Profile | undefined;
  active: string;
  dirty: Record<string, boolean>;
  saved: Snippet[];
  open: (s: Snippet, hit?: TextHit) => void;
  select: (t: Tab, hit?: TextHit) => void;
  actions: {
    icon: LucideIcon;
    title: string;
    shortcut: string;
    run: () => void;
  }[];
  close: () => void;
}) {
  const [term, setTerm] = useState("");
  function location(t: Tab | Snippet, condition?: string, schema?: string) {
    const names = [profile(t.id)?.name, condition, t.database, schema];
    if (folders.length > 1) {
      for (const s of folders)
        if (
          s.id &&
          (hasMember(s, { id: t.id }) ||
            hasMember(s, { id: t.id, database: t.database }))
        )
          names.push(s.name);
    }
    return names;
  }
  const savedTabs = new Map(
    tabs.filter((t) => t.bookmarkId).map((t) => [t.bookmarkId, t.uid]),
  );
  const snapshotTabs = new Set<string>();
  const openSnapshots = new Set<Snippet>();
  for (const s of saved) {
    const uid = s.bookmarkId && savedTabs.get(s.bookmarkId);
    if (!uid || !drafts.has(uid)) continue;
    const copy = currentSnapshot(tabs, s, dirty);
    if (copy) {
      snapshotTabs.add(copy.uid);
      openSnapshots.add(s);
    }
  }
  function rowLimit(limit?: number) {
    return limit != null ? limit + "행" : "";
  }
  const groups: Entry[] = [
    ...tabs.map((t, i) => ({
      title: t.title,
      tab: t,
      query: !t.object ? (drafts.get(t.uid)?.text ?? t.text) : undefined,
      detail: location(
        t,
        t.browse?.filter ||
          (t.object && tabs.some((o) => o.title === t.title && o.browse?.filter)
            ? "전체"
            : ""),
        t.object?.schema,
      )
        .filter(Boolean)
        .join(" · "),
      status: [
        t.pinned ? "고정" : "",
        dirty[t.uid] ? "미저장" : "",
        snapshotTabs.has(t.uid) ? "저장본" : "",
        t.bookmarkId || t.copyOf
          ? rowLimit(drafts.get(t.uid)?.limit ?? t.limit)
          : "",
        active === t.uid ? "현재 탭" : "",
      ]
        .filter(Boolean)
        .join(" · "),
      p: profile(t.id),
      group: "열린 탭",
      shortcut: i < 9 ? "⌘ " + (i + 1) : "",
      prepare: t.object ? () => prepare(t) : undefined,
      run: (hit?: TextHit) => select(t, hit),
    })),
    ...saved
      .filter((s) => profile(s.id))
      .flatMap((s) => {
        const snapshotOf = savedTabs.get(s.bookmarkId);
        if (snapshotOf && (!drafts.has(snapshotOf) || openSnapshots.has(s)))
          return [];
        return [
          {
            title: s.label,
            query: s.query,
            snapshotOf,
            status: snapshotOf
              ? ["저장본", rowLimit(s.limit), "사본 열기"]
                  .filter(Boolean)
                  .join(" · ")
              : rowLimit(s.limit),
            icon: Bookmark,
            detail: location(s).filter(Boolean).join(" · "),
            group: "저장한 쿼리",
            p: profile(s.id),
            run: (hit?: TextHit) => open(s, hit),
          },
        ];
      }),
    ...actions.map((a) => ({ ...a, detail: "", group: "작업" })),
  ];
  const search = term.toLowerCase().trim();
  const terms = search.split(/\s+/);
  // Preserve group order, but put exact and prefix title hits before SQL body matches.
  function rank(a: Entry) {
    const title = a.title.toLowerCase();
    if (title === search) return 0;
    if (title.startsWith(search)) return 1;
    if (terms.every((t) => title.includes(t))) return 2;
    return 3;
  }
  const sections = ["열린 탭", "저장한 쿼리", "작업"];
  // A named draft and its snapshot are two different destinations, even
  // if their only difference is the maximum number of rows.
  const matches = !search
    ? groups.filter((a) => !a.snapshotOf)
    : groups
        .filter((a) => {
          const names = [a.title, a.detail, a.group].join(" ").toLowerCase();
          const status = a.status || "";
          // 50행 must not also select a copy limited to 250행.
          const bodyTerms = terms.filter((t) => {
            if (names.includes(t)) return false;
            return /^\d+행$/.test(t)
              ? !status.split(" ").includes(t)
              : !status.includes(t);
          });
          if (bodyTerms.length) {
            const sql = a.query?.toLowerCase();
            if (!sql || !bodyTerms.every((t) => sql.includes(t))) return false;
            a.bodyTerms = bodyTerms;
          }
          return true;
        })
        .sort((a, b) =>
          a.group === b.group
            ? rank(a) - rank(b)
            : sections.indexOf(a.group) - sections.indexOf(b.group),
        );
  // Never query a server while typing. Reuse the explorer's search rules,
  // and keep separate filtered tabs distinct from the normal object tab.
  let hiddenObjects = 0;
  if (search) {
    const shown = new Set(
      matches.flatMap(({ tab }) =>
        tab?.object && !tab.independent ? [objectKey(tab)] : [],
      ),
    );
    let visible = 0;
    const current = tabs.find((t) => t.uid === active);
    for (const hit of findMatches(
      profiles,
      catalog,
      search,
      folders,
      current,
    )) {
      if (!hit.object || hit.db === undefined) continue;
      const { p, db, object } = hit;
      const target = { id: p.id, database: db, object };
      if (shown.has(objectKey(target))) continue;
      if (visible++ >= 100) {
        hiddenObjects++;
        continue;
      }
      matches.push({
        title: hit.name,
        detail: hit.detail,
        engine: p.engine,
        endpoint: p.host + ":" + p.port,
        group: "불러온 객체",
        prepare: () => prepare(target),
        run: () => browse(target),
      });
    }
  }
  return (
    <SwitchList
      searchTree={searchTree}
      total={search ? matches.length + hiddenObjects : undefined}
      title="빠른 전환"
      searchLabel="탭, 쿼리 및 작업 찾기"
      placeholder="탭, 객체, 쿼리 본문 또는 작업 검색"
      empty="열린 탭, 저장한 쿼리와 불러온 객체에 일치 항목이 없습니다."
      term={term}
      setTerm={setTerm}
      matches={matches}
      close={close}
    />
  );
}

// A breadcrumb has a fixed destination, even when another source is
// selected in the sidebar. Never fall back to a different connection.
export function DatabaseObjects({
  tab,
  profile,
  objects,
  browse,
  prepare,
  close,
}: {
  tab: Tab;
  profile: Profile;
  objects: DbObject[];
  browse: (target: Target) => void;
  prepare: (target: Target) => void;
  close: () => void;
}) {
  const [term, setTerm] = useState("");
  const query = term.trim().toLowerCase();
  const terms = query.split(/\s+/);
  const database = databaseLabel(profile, tab.database) || "기본 DB";
  const group = profile.name + "  /  " + database;
  const key = redis(profile.engine);
  const collection = profile.engine === "mongodb";
  const current = objectKey(tab);
  function rank(object: DbObject) {
    const name = object.name.toLowerCase();
    return name === query ? 0 : name.startsWith(query) ? 1 : 2;
  }
  const filtered = query
    ? objects
        .filter((object) => {
          const name = [object.schema, object.name]
            .filter(Boolean)
            .join(".")
            .toLowerCase();
          return terms.every((word) => name.includes(word));
        })
        .sort((a, b) => rank(a) - rank(b))
    : objects;
  const matches = filtered.slice(0, 100).map((object): Entry => {
    const target = { id: tab.id, database: tab.database, object };
    const view = object.kind === "view";
    return {
      group,
      title: object.name,
      detail: [
        object.schema,
        key ? "키" : collection ? "컬렉션" : view ? "뷰" : "테이블",
      ]
        .filter(Boolean)
        .join(" · "),
      icon: key ? KeyRound : collection ? FileJson2 : view ? Eye : Table2,
      status:
        objectKey(target) === current && !tab.independent
          ? "현재 탭"
          : undefined,
      run: () => browse(target),
      prepare: () => prepare(target),
    };
  });
  return (
    <SwitchList
      title="현재 DB에서 열기"
      searchLabel="현재 DB의 객체 검색"
      placeholder={database + "에서 불러온 객체 검색"}
      empty="이 DB에서 불러온 객체 중 일치하는 항목이 없습니다."
      term={term}
      setTerm={setTerm}
      matches={matches}
      total={filtered.length}
      close={close}
    />
  );
}

export type ConsoleSource = {
  tab: Tab;
  profile: Profile;
  query: string;
  limit: number;
  selection?: string;
};
export function ConsoleTarget({
  source,
  profiles,
  catalog,
  folders,
  open,
  close,
}: {
  source: ConsoleSource;
  profiles: Profile[];
  catalog: ReadonlyMap<Profile, Catalog>;
  folders: Section[];
  open: (target: Target, text: string, limit: number, title: string) => void;
  close: () => void;
}) {
  const [term, setTerm] = useState("");
  const { tab, profile, query, limit, selection } = source;
  const [partial, setPartial] = useState(!!selection);
  const sourceSearch = term.toLowerCase().trim().replace(/\s+/g, " ");
  // In a Redis target a DB number is one exact field, never a loose
  // digit in a host, port or a different database (1 versus 10).
  const dbNumber = redis(profile.engine)
    ? sourceSearch.match(/(?:^|\s)db\s*(\d+)(?=\s|$)/)
    : null;
  const targetSearch = dbNumber
    ? sourceSearch.replace(dbNumber[0], "").trim()
    : sourceSearch;
  const terms = targetSearch.split(/\s+/);
  const family = (engine: Engine) =>
    sql(engine) ? "SQL" : redis(engine) ? "Redis" : "MongoDB";
  // Use only already-known destinations. Opening this picker never connects
  // to another server or sends the source query there.
  const choices = profiles
    .filter((p) => family(p.engine) === family(profile.engine))
    .flatMap((p) => {
      const loaded = catalog.get(p);
      const shortcuts = folders.flatMap((s) =>
        s.members
          .filter((m) => m.id === p.id && m.database !== undefined)
          .map((m) => m.database!),
      );
      const databases = new Set([
        p.database,
        ...(p.id === tab.id ? [tab.database] : []),
        ...shortcuts,
        ...(loaded?.databases ?? []),
        ...(loaded?.objects.keys() ?? []),
      ]);
      return [...databases].flatMap((database) => {
        if (dbNumber && database !== String(Number(dbNumber[1]))) return [];
        const target = { id: p.id, database };
        const groups = folders
          .filter((s) => hasMember(s, { id: p.id }) || hasMember(s, target))
          .map((s) => s.name);
        const label = databaseLabel(p, database) || "기본 DB";
        const endpoint = p.host + ":" + p.port;
        const names = [p.name, engines[p.engine][0], label, endpoint, ...groups]
          .join(" ")
          .toLowerCase();
        if (!terms.every((t) => names.includes(t))) return [];
        const same = tab.id === p.id && database === tab.database;
        const rank = same
          ? 2
          : database === tab.database
            ? 0
            : database === p.database
              ? 1
              : 3;
        const exact = [p.name, engines[p.engine][0], label, endpoint].some(
          (s) => s.toLowerCase() === targetSearch,
        );
        return [{ p, target, label, endpoint, same, rank, exact }];
      });
    })
    .sort((a, b) => Number(b.exact) - Number(a.exact) || a.rank - b.rank);
  const matches = choices.map(({ p, target, label, endpoint, same, rank }) => ({
    title: p.name,
    engine: p.engine,
    detail: label,
    endpoint,
    status: [same && "현재", p.readOnly && "읽기 전용"]
      .filter(Boolean)
      .join(" · "),
    group:
      !sourceSearch && rank === 3 ? "다른 데이터베이스" : "새 콘솔에서 열기",
    run: () =>
      open(target, partial && selection ? selection : query, limit, tab.title),
  }));
  return (
    <SwitchList
      title="다른 연결에서 열기"
      searchLabel="대상 연결과 DB 검색"
      placeholder={family(profile.engine) + " 연결, DB 또는 섹션 검색"}
      empty="일치하는 연결이나 DB가 없습니다."
      highlightTerms={
        dbNumber
          ? [...terms.filter(Boolean), "db " + Number(dbNumber[1])]
          : undefined
      }
      term={term}
      setTerm={setTerm}
      matches={matches}
      close={close}
      footer={
        <>
          {selection ? (
            <div className="segments" role="group" aria-label="가져올 범위">
              {[true, false].map((part) => (
                <button
                  type="button"
                  key={Number(part)}
                  className={part === partial ? "sel" : ""}
                  aria-pressed={part === partial}
                  onClick={(e) => {
                    setPartial(part);
                    e.currentTarget
                      .closest("dialog")
                      ?.querySelector("input")
                      ?.focus();
                  }}
                >
                  {part
                    ? "선택 " + selection.trimEnd().split("\n").length + "줄"
                    : "전체 쿼리"}
                </button>
              ))}
            </div>
          ) : (
            <span>전체 쿼리 ·</span>
          )}
          <span>최대 {limit}행 · 자동 실행 안 함</span>
          <span className="spacer" />
        </>
      }
    />
  );
}

function SwitchList({
  title,
  searchLabel,
  searchTree,
  total,
  highlightTerms,
  placeholder,
  empty,
  term,
  setTerm,
  matches,
  close,
  footer,
}: {
  title: string;
  searchLabel: string;
  searchTree?: (text: string) => void;
  total?: number;
  highlightTerms?: string[];
  placeholder: string;
  empty: string;
  term: string;
  setTerm: (s: string) => void;
  matches: Entry[];
  close: () => void;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [index, setIndex] = useState(0);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  const search = term.toLowerCase().trim();
  const terms = highlightTerms ?? search.split(/\s+/);
  function highlight(title: string) {
    if (!search) return title;
    const text = title.toLowerCase();
    const first = terms.find((t) => text.includes(t));
    if (!first) return title;
    const start = text.indexOf(first);
    return (
      <>
        {title.slice(0, start)}
        <mark>{title.slice(start, start + first.length)}</mark>
        {title.slice(start + first.length)}
      </>
    );
  }
  const selected = Math.min(index, matches.length - 1);
  const selectedEntry = matches[selected];
  function prepare(entry?: Entry) {
    if (!entry?.prepare) return;
    close();
    entry.prepare();
  }
  function explore() {
    close();
    searchTree?.(term.trim());
  }
  function run(entry?: Entry) {
    if (!entry) return;
    close();
    entry.run(
      entry.query ? snippetHit(entry.query, entry.bodyTerms) : undefined,
    );
  }
  useEffect(() => {
    document
      .getElementById("switch-" + selected)
      ?.scrollIntoView({ block: "nearest" });
  }, [selected, term]);
  return (
    <Modal title={title} close={close}>
      <div className="switcher">
        <label>
          <Search size={18} />
          <input
            ref={ref}
            aria-label={searchLabel}
            placeholder={placeholder}
            autoComplete="off"
            spellCheck={false}
            value={term}
            onChange={(e) => {
              setIndex(0);
              setTerm(e.target.value);
            }}
            role="combobox"
            aria-expanded="true"
            aria-controls="switcher-list"
            aria-activedescendant={
              selected >= 0 ? "switch-" + selected : undefined
            }
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return;
              if (
                searchTree &&
                (e.metaKey || e.ctrlKey) &&
                e.key.toLowerCase() === "k"
              ) {
                e.preventDefault();
                e.stopPropagation();
                explore();
                return;
              }
              if (
                matches.length &&
                (e.key === "PageDown" || e.key === "PageUp")
              ) {
                e.preventDefault();
                setIndex(
                  Math.max(
                    0,
                    Math.min(
                      matches.length - 1,
                      selected + (e.key === "PageDown" ? 7 : -7),
                    ),
                  ),
                );
              }
              if (e.key === "Enter") {
                e.preventDefault();
                if (e.altKey) prepare(selectedEntry);
                else run(selectedEntry);
              }
              if (
                (e.key === "ArrowUp" || e.key === "ArrowDown") &&
                matches.length
              ) {
                e.preventDefault();
                setIndex(
                  (selected +
                    matches.length +
                    (e.key === "ArrowDown" ? 1 : -1)) %
                    matches.length,
                );
              }
            }}
          />
          {(search || total !== undefined) && (
            <small role="status">
              {total && total > matches.length ? matches.length + " / " : ""}
              {total ?? matches.length}개
            </small>
          )}
        </label>
        <div role="listbox" id="switcher-list" aria-label="검색 결과">
          {matches.map((a, i) => (
            <div key={i} className="switch-item">
              {matches[i - 1]?.group !== a.group && <small>{a.group}</small>}
              <button
                tabIndex={-1}
                role="option"
                id={"switch-" + i}
                aria-selected={selected === i}
                aria-label={[
                  a.title,
                  a.detail,
                  a.endpoint,
                  a.status,
                  a.bodyTerms?.join(" "),
                ]
                  .filter(Boolean)
                  .join(" ")}
                title={[a.title, a.detail, a.endpoint, a.status]
                  .filter(Boolean)
                  .join(" · ")}
                onMouseMove={() => setIndex(i)}
                onClick={() => run(a)}
              >
                {a.engine ? (
                  <Brand engine={a.engine} size={16} />
                ) : a.tab ? (
                  a.tab.pinned ? (
                    <Pin size={15} />
                  ) : (
                    <TabIcon t={a.tab} p={a.p} />
                  )
                ) : (
                  a.icon && <a.icon size={15} />
                )}
                <strong className="ell">{highlight(a.title)}</strong>
                <span className="ell">{highlight(a.detail)}</span>
                {a.endpoint && (
                  <span className="ell switch-endpoint">
                    {highlight(a.endpoint)}
                  </span>
                )}
                {a.status && <span className="switch-status">{a.status}</span>}
                {a.shortcut && <kbd>{shortcut(a.shortcut)}</kbd>}
                {a.query && (a.bodyTerms || a.tab) && (
                  <code className="ell switch-query">
                    {snippetPreview(a.query, a.bodyTerms ?? [])}
                  </code>
                )}
              </button>
              {a.prepare && (
                <button
                  type="button"
                  className="iconbtn switch-prepare"
                  tabIndex={-1}
                  aria-label={a.title + " · " + a.detail + " 기본 쿼리 열기"}
                  title={shortcut("기본 쿼리 열기 (⌥↵) · 자동 실행 안 함")}
                  onClick={() => prepare(a)}
                >
                  <SquareTerminal />
                </button>
              )}
            </div>
          ))}
          {!matches.length && <p>{empty}</p>}
        </div>
        <footer>
          {footer}
          {searchTree && search && (
            <button type="button" className="plain" onClick={explore}>
              탐색기에서 찾기 <kbd>{shortcut("⌘ K")}</kbd>
            </button>
          )}
          {!footer && <span className="spacer" />}
          {selectedEntry?.prepare && (
            <>
              <kbd>{shortcut("⌥↵")}</kbd>기본 쿼리 열기
            </>
          )}
          <kbd>↑ ↓</kbd>이동 <kbd>{shortcut("↵")}</kbd>열기 <kbd>Esc</kbd>닫기
        </footer>
      </div>
    </Modal>
  );
}

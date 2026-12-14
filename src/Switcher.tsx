import { shortcut } from "./platform";
import { useEffect, useRef, useState } from "react";
import {
  type LucideIcon,
  Bookmark,
  Pin,
  FileJson2,
  KeyRound,
  Search,
  SquareTerminal,
  Table2,
} from "lucide-react";
import { Modal } from "./ui";
import { snippetPreview } from "./SearchPreview";
import { type Profile, type Tab, type Snippet, redis } from "./core";
import { hasMember, type Section } from "./sections";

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
  status?: string;
  group: string;
  shortcut?: string;
  icon?: LucideIcon;
  tab?: Tab;
  query?: string;
  bodyTerms?: string[];
  snapshotOf?: string;
  p?: Profile;
  run: () => void;
};
export function Switcher({
  tabs,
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
  drafts: ReadonlyMap<string, string>;
  folders: Section[];
  profile: (id: string) => Profile | undefined;
  active: string;
  dirty: Record<string, boolean>;
  saved: Snippet[];
  open: (s: Snippet, separate?: boolean) => void;
  select: (t: Tab) => void;
  actions: {
    icon: LucideIcon;
    title: string;
    shortcut: string;
    run: () => void;
  }[];
  close: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [term, setTerm] = useState("");
  const [index, setIndex] = useState(0);
  useEffect(() => {
    ref.current?.focus();
  }, []);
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
  const groups: Entry[] = [
    ...tabs.map((t, i) => ({
      title: t.title,
      tab: t,
      query: !t.object ? (drafts.get(t.uid) ?? t.text) : undefined,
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
        active === t.uid ? "현재 탭" : "",
      ]
        .filter(Boolean)
        .join(" · "),
      p: profile(t.id),
      group: "열린 탭",
      shortcut: i < 9 ? "⌘ " + (i + 1) : "",
      run: () => select(t),
    })),
    ...saved
      .filter((s) => profile(s.id))
      .flatMap((s) => {
        const snapshotOf = savedTabs.get(s.bookmarkId);
        if (snapshotOf && !drafts.has(snapshotOf)) return [];
        return [
          {
            title: s.label,
            query: s.query,
            snapshotOf,
            status: snapshotOf ? "저장본 · 사본 열기" : undefined,
            icon: Bookmark,
            detail: location(s).filter(Boolean).join(" · "),
            group: "저장한 쿼리",
            p: profile(s.id),
            run: () => open(s, !!snapshotOf),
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
  // Prefer the live tab. A match found only in its last saved version
  // must never take the user to different text or replace a draft.
  const matchedTabs = new Set<string>();
  const matches = !search
    ? groups.filter((a) => !a.snapshotOf)
    : groups
        .filter((a) => {
          if (a.snapshotOf && matchedTabs.has(a.snapshotOf)) return false;
          const names = [a.title, a.detail, a.status, a.group]
            .join(" ")
            .toLowerCase();
          const bodyTerms = terms.filter((t) => !names.includes(t));
          if (bodyTerms.length) {
            const sql = a.query?.toLowerCase();
            if (!sql || !bodyTerms.every((t) => sql.includes(t))) return false;
            a.bodyTerms = bodyTerms;
          }
          if (a.tab) matchedTabs.add(a.tab.uid);
          return true;
        })
        .sort((a, b) =>
          a.group === b.group
            ? rank(a) - rank(b)
            : sections.indexOf(a.group) - sections.indexOf(b.group),
        );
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
  function run(entry?: Entry) {
    if (!entry) return;
    close();
    entry.run();
  }
  useEffect(() => {
    document
      .getElementById("switch-" + selected)
      ?.scrollIntoView({ block: "nearest" });
  }, [selected, term]);
  return (
    <Modal title="빠른 전환" close={close}>
      <div className="switcher">
        <label>
          <Search size={17} />
          <input
            ref={ref}
            aria-label="탭, 쿼리 및 작업 찾기"
            placeholder="탭 이름, 연결, 쿼리 본문 또는 작업 검색"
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
                run(matches[selected]);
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
        </label>
        <div role="listbox" id="switcher-list" aria-label="검색 결과">
          {matches.map((a, i) => (
            <div key={i}>
              {matches[i - 1]?.group !== a.group && <small>{a.group}</small>}
              <button
                tabIndex={-1}
                role="option"
                id={"switch-" + i}
                aria-selected={selected === i}
                aria-label={[
                  a.title,
                  a.detail,
                  a.status,
                  a.bodyTerms?.join(" "),
                ]
                  .filter(Boolean)
                  .join(" ")}
                title={[a.title, a.detail, a.status]
                  .filter(Boolean)
                  .join(" · ")}
                onMouseMove={() => setIndex(i)}
                onClick={() => run(a)}
              >
                {a.tab ? (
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
                {a.status && <span className="switch-status">{a.status}</span>}
                {a.shortcut && <kbd>{shortcut(a.shortcut)}</kbd>}
                {a.bodyTerms && a.query && (
                  <code className="ell switch-query">
                    {snippetPreview(a.query, a.bodyTerms)}
                  </code>
                )}
              </button>
            </div>
          ))}
          {!matches.length && <p>일치하는 탭, 쿼리 또는 작업이 없습니다.</p>}
        </div>
        <footer>
          <kbd>↑ ↓</kbd>이동 <kbd>{shortcut("↵")}</kbd>열기 <kbd>Esc</kbd>닫기
        </footer>
      </div>
    </Modal>
  );
}

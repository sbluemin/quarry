import { useEffect, useRef, useState } from "react";
import {
  CornerDownLeft,
  FileJson2,
  KeyRound,
  Search,
  SquareTerminal,
  Table2,
} from "lucide-react";
import { Brand, Modal } from "./ui";
import { type Profile, type Tab, type Snippet, redis } from "./core";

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
  group: string;
  shortcut?: string;
  p?: Profile;
  run: () => void;
};
export function Switcher({
  tabs,
  profile,
  active,
  dirty,
  saved,
  open,
  select,
  actions,
  close,
}: {
  tabs: Tab[];
  profile: (id: string) => Profile | undefined;
  active: string;
  dirty: Record<string, boolean>;
  saved: Snippet[];
  open: (s: Snippet) => void;
  select: (t: Tab) => void;
  actions: { title: string; shortcut: string; run: () => void }[];
  close: () => void;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const [term, setTerm] = useState("");
  const [index, setIndex] = useState(0);
  useEffect(() => {
    ref.current?.focus();
  }, []);
  const groups: Entry[] = [
    ...tabs.map((t, i) => ({
      title: t.title,
      detail: [
        profile(t.id)?.name,
        t.database,
        t.object?.schema,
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
      .filter(
        (s) =>
          !!profile(s.id) && !tabs.some((t) => t.bookmarkId === s.bookmarkId),
      )
      .map((s) => ({
        title: s.label,
        detail: [profile(s.id)?.name, s.database].filter(Boolean).join(" · "),
        group: "저장한 쿼리",
        p: profile(s.id),
        run: () => open(s),
      })),
    ...actions.map((a) => ({ ...a, detail: "", group: "작업" })),
  ];
  const terms = term.toLowerCase().trim().split(/\s+/);
  const matches = groups.filter((a) =>
    terms.every((t) =>
      [a.title, a.detail, a.group].join(" ").toLowerCase().includes(t),
    ),
  );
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
            placeholder="탭 이름, 연결, 저장한 쿼리 또는 작업 검색"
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
                onMouseMove={() => setIndex(i)}
                onClick={() => run(a)}
              >
                {a.p ? (
                  <Brand size={17} engine={a.p.engine} />
                ) : (
                  <CornerDownLeft size={16} />
                )}
                <strong className="ell">{a.title}</strong>
                <span className="ell">{a.detail}</span>
                {a.shortcut && <kbd>{a.shortcut}</kbd>}
              </button>
            </div>
          ))}
          {!matches.length && <p>일치하는 탭, 쿼리 또는 작업이 없습니다.</p>}
        </div>
        <footer>
          <kbd>↑ ↓</kbd>이동 <kbd>↵</kbd>열기 <kbd>Esc</kbd>닫기
        </footer>
      </div>
    </Modal>
  );
}

import { useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowDown,
  ArrowUp,
  Check,
  FolderPlus,
  Pencil,
  Plus,
  Trash2,
} from "lucide-react";
import { type Profile, uid, redis } from "./core";
import { Brand, Confirm, Modal } from "./ui";
import {
  deleteSection,
  foldedName,
  type Member,
  memberKey,
  moveMember,
  putSection,
  reorderSection,
  type Section,
  sectionFor,
} from "./sections";
import type { SourceSections } from "./useSections";

export type SectionPopup = {
  trigger: HTMLElement;
  x: number;
  y: number;
  target: Section | Member;
};
export type SectionDraft = { initial?: Section; selected?: Member };

type Controls = {
  groups: SourceSections;
  profiles: Profile[];
  add: (section: string) => void;
  menu?: SectionPopup;
  edit?: SectionDraft;
  showMenu: (menu?: SectionPopup) => void;
  showEditor: (draft?: SectionDraft) => void;
};
export function SectionControls({
  groups,
  profiles,
  menu,
  edit,
  add,
  showMenu,
  showEditor,
}: Controls) {
  const [remove, setRemove] = useState<Section>();
  const { sections, update } = groups;
  function close() {
    showMenu();
    if (menu?.trigger.isConnected) menu.trigger.focus({ preventScroll: true });
  }
  if (edit)
    return (
      <SectionEditor
        draft={edit}
        profiles={profiles}
        groups={groups}
        cancel={() => showEditor()}
        save={(section) => {
          update(putSection(sections, section));
          showEditor();
        }}
      />
    );
  if (remove)
    return (
      <Confirm
        title="섹션 삭제"
        action="섹션 삭제"
        body={
          <>
            <strong>{remove.name}</strong> 섹션을 삭제할까요? 연결은 미분류로
            이동합니다.
            {remove.members.some((m) => m.database) &&
              " 이 섹션의 DB 바로가기도 제거됩니다."}
          </>
        }
        onCancel={() => setRemove(undefined)}
        onOk={() => {
          update(deleteSection(sections, remove.id));
          setRemove(undefined);
        }}
      />
    );
  if (!menu) return null;
  const target = menu.target;
  const section = "members" in target ? target : undefined;
  const item = "members" in target ? undefined : target;
  const owner = item && sectionFor(sections, item);
  const index = section ? sections.indexOf(section) : -1;
  const title = section
    ? section.name + " 섹션"
    : item?.database
      ? "DB 바로가기"
      : "섹션으로 이동";
  return (
    <SectionMenu
      key={JSON.stringify([menu.x, menu.y])}
      menu={menu}
      title={title}
      close={close}
    >
      {section && (
        <>
          <button
            role="menuitem"
            onClick={() => showEditor({ initial: section })}
          >
            <Pencil />
            섹션 편집
          </button>
          <button role="menuitem" onClick={() => add(section.id)}>
            <Plus />
            연결 추가
          </button>
          {sections.length > 2 && (
            <>
              <div role="separator" />
              <button
                role="menuitem"
                disabled={index <= 0}
                onClick={() => update(reorderSection(sections, section.id, -1))}
              >
                <ArrowUp />
                위로 이동
              </button>
              <button
                role="menuitem"
                disabled={index >= sections.length - 2}
                onClick={() => update(reorderSection(sections, section.id, 1))}
              >
                <ArrowDown />
                아래로 이동
              </button>
            </>
          )}
          <div role="separator" />
          <button role="menuitem" onClick={() => setRemove(section)}>
            <Trash2 />
            섹션 삭제
          </button>
        </>
      )}
      {item && (
        <>
          <strong className="ell">{title}</strong>
          {sections
            .filter((s) => s.id || (!item.database && sections.length > 1))
            .map((s) => (
              <button
                role="menuitem"
                aria-current={owner === s ? true : undefined}
                key={s.id}
                onClick={() => {
                  if (owner !== s) update(moveMember(sections, item, s.id));
                }}
              >
                {owner === s && <Check />}
                <span className="ell">{s.name}</span>
              </button>
            ))}
          {sections.length > 1 && <div role="separator" />}
          <button
            role="menuitem"
            onClick={() => showEditor({ selected: item })}
          >
            <FolderPlus />새 섹션에 추가
          </button>
          {owner && item.database && (
            <button
              role="menuitem"
              onClick={() => update(moveMember(sections, item, ""))}
            >
              <Trash2 />
              바로가기 제거
            </button>
          )}
        </>
      )}
    </SectionMenu>
  );
}

function SectionMenu({
  menu,
  children,
  close,
  title,
}: {
  menu: SectionPopup;
  children: React.ReactNode;
  close: () => void;
  title: string;
}) {
  const root = useRef<HTMLDivElement>(null);
  const closeRef = useRef(close);
  useLayoutEffect(() => {
    closeRef.current = close;
  });
  useLayoutEffect(() => {
    const el = root.current!;
    el.style.left =
      Math.max(6, Math.min(menu.x, innerWidth - el.offsetWidth - 6)) + "px";
    el.style.top =
      Math.max(6, Math.min(menu.y, innerHeight - el.offsetHeight - 6)) + "px";
    el.querySelector<HTMLButtonElement>("button:enabled")?.focus({
      preventScroll: true,
    });
    const hide = () => closeRef.current();
    function outside(e: Event) {
      if (!el.contains(e.target as Node)) hide();
    }
    window.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", hide);
    window.addEventListener("blur", hide);
    return () => {
      window.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", hide);
      window.removeEventListener("blur", hide);
    };
  }, [menu]);
  return createPortal(
    <div
      ref={root}
      className="tab-menu source-menu"
      role="menu"
      aria-label={title}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        if ((e.target as HTMLElement).closest("button:enabled")) close();
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
        if (e.key === "Escape" || e.key === "Tab") {
          e.preventDefault();
          close();
          return;
        }
        if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return;
        e.preventDefault();
        const choices = Array.from(
          e.currentTarget.querySelectorAll<HTMLButtonElement>("button:enabled"),
        );
        const i = choices.indexOf(document.activeElement as HTMLButtonElement);
        choices[
          e.key === "Home"
            ? 0
            : e.key === "End"
              ? choices.length - 1
              : (i + choices.length + (e.key === "ArrowDown" ? 1 : -1)) %
                choices.length
        ]?.focus();
      }}
    >
      {children}
    </div>,
    document.body,
  );
}

function SectionEditor({
  draft,
  profiles,
  groups,
  save,
  cancel,
}: {
  draft: SectionDraft;
  profiles: Profile[];
  groups: SourceSections;
  save: (item: Section) => void;
  cancel: () => void;
}) {
  const { initial, selected } = draft;
  const [value, setValue] = useState(initial?.name ?? "");
  const [query, setQuery] = useState("");
  const [origin] = useState(initial?.members ?? (selected ? [selected] : []));
  const [members, setMembers] = useState(origin);
  const field = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    field.current?.focus();
    field.current?.select();
  }, []);
  const normalized = foldedName(value);
  const taken = groups.sections.some(
    (s) => s.id !== initial?.id && foldedName(s.name) === normalized,
  );
  const choices = profiles.filter((p) =>
    p.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const selectedIds = new Set(members.map(memberKey));
  const pins = origin.filter((m) => m.database);
  const showProfiles = profiles.length > 0 && !selected?.database;
  function toggle(item: Member) {
    const k = memberKey(item);
    setMembers(
      selectedIds.has(k)
        ? members.filter((m) => memberKey(m) !== k)
        : [...members, item],
    );
  }
  return (
    <Modal title={initial ? "섹션 편집" : "새 섹션"} close={cancel}>
      <form
        className="section-form"
        data-unsaved={
          value !== (initial?.name ?? "") ||
          members.length !== origin.length ||
          members.some((m, i) => memberKey(m) !== memberKey(origin[i]))
        }
        onSubmit={(e) => {
          e.preventDefault();
          if (!normalized || taken) return;
          save({
            id: initial?.id ?? uid(),
            name: value.trim(),
            members,
            collapsed: initial?.collapsed ?? false,
          });
        }}
      >
        <section className="modalbody">
          <label className="section-name">
            섹션 이름
            <input
              autoComplete="off"
              ref={field}
              placeholder="예: 운영, 개발"
              value={value}
              maxLength={48}
              aria-invalid={taken}
              onChange={(e) => setValue(e.target.value)}
            />
          </label>
          {taken && <small role="alert">이미 사용 중인 섹션 이름입니다.</small>}
          {(showProfiles || pins.length > 0) && (
            <>
              {showProfiles && (
                <div className="section-members-title">
                  <span>연결</span>
                  <small>
                    {members.filter((m) => !m.database).length}개 선택
                  </small>
                  {profiles.length > 7 && (
                    <input
                      aria-label="연결 검색"
                      type="search"
                      value={query}
                      onChange={(e) => setQuery(e.target.value)}
                      placeholder="연결 검색"
                    />
                  )}
                </div>
              )}
              <div className="section-members">
                {showProfiles &&
                  choices.map((p) => {
                    const owner = groups.owner.get(p.id);
                    return (
                      <label key={p.id}>
                        <input
                          type="checkbox"
                          aria-label={p.name}
                          checked={selectedIds.has(memberKey({ id: p.id }))}
                          onChange={() => toggle({ id: p.id })}
                        />
                        <Brand engine={p.engine} size={15} />
                        <span className="ell" title={p.name}>
                          {p.name}
                        </span>
                        {owner?.id && owner.id !== initial?.id && (
                          <small className="ell">{owner.name}</small>
                        )}
                      </label>
                    );
                  })}
                {showProfiles && !choices.length && (
                  <p>일치하는 연결이 없습니다.</p>
                )}
                {pins.length > 0 && (
                  <div className="section-members-title">DB 바로가기</div>
                )}
                {pins.map((m) => {
                  const p = profiles.find((p) => p.id === m.id);
                  if (!p) return null;
                  const db = (redis(p.engine) ? "DB " : "") + m.database;
                  return (
                    <label key={memberKey(m)}>
                      <input
                        type="checkbox"
                        aria-label={p.name + " · " + db}
                        checked={selectedIds.has(memberKey(m))}
                        onChange={() => toggle(m)}
                      />
                      <Brand engine={p.engine} size={15} />
                      <span className="ell" title={db}>
                        {db}
                      </span>
                      <small className="ell" title={p.name}>
                        {p.name}
                      </small>
                    </label>
                  );
                })}
              </div>
            </>
          )}
        </section>
        <footer>
          <button type="button" onClick={cancel}>
            취소
          </button>
          <button className="primary" disabled={!normalized || taken}>
            {initial ? "저장" : "섹션 만들기"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

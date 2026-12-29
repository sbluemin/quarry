import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { TreeMenu, type MenuAnchor } from "./TreeMenu";
import { shortcut } from "./platform";
import {
  ArrowDown,
  ArrowUp,
  Check,
  FolderPlus,
  Pencil,
  Plus,
  Settings2,
  SquareTerminal,
  Trash2,
} from "lucide-react";
import { type Profile, uid, redis } from "./core";
import { Brand, Confirm, Modal } from "./ui";
import {
  deleteSection,
  foldedName,
  hasMember,
  type Member,
  memberKey,
  moveMember,
  putSection,
  removeShortcut,
  reorderSection,
  type Section,
} from "./sections";
import type { SourceSections } from "./useSections";

export type SectionPopup = MenuAnchor & {
  target: Section | Member;
  pinSection?: string;
};
export type SectionDraft = { initial?: Section; selected?: Member };

export const databaseLabel = (p: Profile, db: string) =>
  redis(p.engine) ? "DB " + db : db;

// Reserve the tail for environment names that differ only at the end.
export function TreeLabel({
  name,
  title = name,
}: {
  name: string;
  title?: string | null;
}) {
  const chars = Array.from(name);
  if (chars.length <= 12)
    return (
      <span className="ell" title={title ?? undefined}>
        {name}
      </span>
    );
  const tail = 7;
  return (
    <span className="ell section-label" title={title ?? undefined}>
      <span>{chars.slice(0, chars.length - tail).join("")}</span>
      <span>{chars.slice(chars.length - tail).join("")}</span>
    </span>
  );
}

type Catalog = ReadonlyMap<
  Profile,
  { databases: string[]; objects: ReadonlyMap<string, unknown> }
>;
type Controls = {
  groups: SourceSections;
  catalog: Catalog;
  reveal: (id: string, member?: Member) => void;
  profiles: Profile[];
  add: (section: string) => void;
  configure: (profile: Profile) => void;
  openConsole: (profile: Profile, database?: string) => void;
  menu?: SectionPopup;
  edit?: SectionDraft;
  showMenu: (menu?: SectionPopup) => void;
  showEditor: (draft?: SectionDraft) => void;
};
export function SectionControls({
  groups,
  catalog,
  reveal,
  profiles,
  menu,
  edit,
  add,
  configure,
  openConsole,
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
        catalog={catalog}
        profiles={profiles}
        groups={groups}
        cancel={() => showEditor()}
        save={(section) => {
          update(putSection(sections, section));
          showEditor();
          reveal(section.id, edit.selected);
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
  const owner = item && !item.database ? groups.owner.get(item.id) : undefined;
  const connection = item && profiles.find((p) => p.id === item.id);
  function unpin(member: Member, id: string) {
    update(removeShortcut(sections, member, id));
    if (menu?.pinSection === id) reveal(id);
  }
  const index = section ? sections.indexOf(section) : -1;
  const title = section
    ? section.name + " 섹션"
    : item?.database
      ? "DB 바로가기"
      : "섹션으로 이동";
  return (
    <TreeMenu
      key={JSON.stringify([menu.x, menu.y])}
      menu={menu}
      title={
        connection && !item?.database ? connection.name + " 연결 메뉴" : title
      }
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
          {connection && (
            <>
              <strong className="connection-menu-name">
                {connection.name}
                {item.database &&
                  " · " + databaseLabel(connection, item.database)}
              </strong>
              <button
                role="menuitem"
                onClick={() => openConsole(connection, item.database)}
              >
                <SquareTerminal /> 콘솔 열기
                <kbd aria-hidden="true">{shortcut("⌥↵")}</kbd>
              </button>
              {!item.database && (
                <button role="menuitem" onClick={() => configure(connection)}>
                  <Settings2 /> 연결 설정
                </button>
              )}
              <div role="separator" />
            </>
          )}
          <strong className="ell">{title}</strong>
          {sections
            .filter((s) => s.id || (!item.database && sections.length > 1))
            .map((s) => {
              const checked = hasMember(s, item);
              return (
                <button
                  role="menuitem"
                  aria-current={checked ? true : undefined}
                  title={s.name}
                  aria-description={
                    item.database
                      ? checked
                        ? "이 섹션에서 바로가기 제거"
                        : "이 섹션에 바로가기 추가"
                      : undefined
                  }
                  key={s.id}
                  onClick={() => {
                    if (item.database && checked) return unpin(item, s.id);
                    if (!checked) update(moveMember(sections, item, s.id));
                    reveal(s.id, item);
                  }}
                >
                  {checked && <Check />}
                  <span className="section-destination">{s.name}</span>
                </button>
              );
            })}
          {sections.length > 1 && <div role="separator" />}
          <button
            role="menuitem"
            onClick={() => showEditor({ selected: item })}
          >
            <FolderPlus />
            {owner?.id ? "새 섹션으로 이동" : "새 섹션에 추가"}
          </button>
          {menu.pinSection && item.database && (
            <button
              role="menuitem"
              onClick={() => unpin(item, menu.pinSection!)}
            >
              <Trash2 />
              바로가기 제거
            </button>
          )}
        </>
      )}
    </TreeMenu>
  );
}

function SectionEditor({
  draft,
  catalog,
  profiles,
  groups,
  save,
  cancel,
}: {
  draft: SectionDraft;
  catalog: Catalog;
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
  const [dbMode, setDbMode] = useState(
    () =>
      !!selected?.database ||
      (!!origin.length && origin.every((m) => m.database)),
  );
  const selectedIds = new Set(members.map(memberKey));
  const terms = foldedName(query).split(/\s+/);
  const pinCount = members.filter((m) => m.database).length;
  const databases = useMemo(
    () =>
      profiles.flatMap((p) => {
        const info = catalog.get(p);
        const names = new Set([
          p.database,
          ...(info?.databases ?? []),
          ...(info?.objects.keys() ?? []),
          ...groups.sections.flatMap((s) =>
            s.members.filter((m) => m.id === p.id).map((m) => m.database),
          ),
        ]);
        return Array.from(names).flatMap((database) =>
          database ? [{ p, database }] : [],
        );
      }),
    [profiles, catalog, groups.sections],
  );
  const available = dbMode
    ? databases
    : profiles.map((p) => ({ p, database: undefined }));
  const choices = available.filter(({ p, database }) => {
    const full = foldedName(
      [p.name, database && databaseLabel(p, database)].join(" "),
    );
    return terms.every((term) => full.includes(term));
  });
  function mode(db: boolean) {
    setDbMode(db);
    setQuery("");
  }
  function ownerHint(item: Member) {
    const owner = groups.owner.get(item.id);
    if (!owner?.id) return;
    const checked = selectedIds.has(memberKey(item));
    if (owner.id === initial?.id) return checked ? undefined : "미분류로 이동";
    return owner.name + (checked ? "에서 이동" : "");
  }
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
          {profiles.length > 0 && (
            <>
              <div className="section-members-title">
                <div
                  className="section-modes"
                  role="group"
                  aria-label="섹션에 넣을 항목"
                >
                  <button
                    type="button"
                    aria-label="연결"
                    aria-pressed={!dbMode}
                    onClick={() => mode(false)}
                  >
                    연결 <small>{members.length - pinCount}</small>
                  </button>
                  <button
                    type="button"
                    aria-label="DB 바로가기"
                    aria-pressed={dbMode}
                    onClick={() => mode(true)}
                    title="여러 섹션에 같은 DB를 추가할 수 있습니다"
                  >
                    DB 바로가기 <small>{pinCount}</small>
                  </button>
                </div>
                {(dbMode || profiles.length > 7) && (
                  <input
                    aria-label={dbMode ? "DB 검색" : "연결 검색"}
                    type="search"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder={dbMode ? "연결명 또는 DB 이름" : "연결 검색"}
                  />
                )}
              </div>
              <div
                className="section-members"
                key={String(dbMode)}
                style={{
                  height: Math.max(profiles.length, databases.length, 2) * 32,
                }}
              >
                {choices.map(({ p, database }) => {
                  const item: Member = database
                    ? { id: p.id, database }
                    : { id: p.id };
                  const label = database ? databaseLabel(p, database) : p.name;
                  const hint = database ? p.name : ownerHint(item);
                  const key = memberKey(item);
                  return (
                    <label key={key}>
                      <input
                        type="checkbox"
                        aria-label={database ? p.name + " · " + label : p.name}
                        checked={selectedIds.has(key)}
                        onChange={() => toggle(item)}
                      />
                      <Brand engine={p.engine} size={15} />
                      <TreeLabel name={label} />
                      {hint && (
                        <small>
                          <TreeLabel name={hint} />
                        </small>
                      )}
                    </label>
                  );
                })}
                {!choices.length && (
                  <p>
                    {!dbMode
                      ? "일치하는 연결이 없습니다."
                      : query
                        ? "일치하는 DB가 없습니다."
                        : "데이터 소스에서 연결을 펼쳐 DB를 불러오세요."}
                  </p>
                )}
              </div>
              <small className="section-hint">
                {dbMode
                  ? "기본 DB와 불러온 DB를 여러 섹션에 추가할 수 있습니다."
                  : "연결은 한 섹션에만 속합니다. 선택하면 이 섹션으로 이동합니다."}
              </small>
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

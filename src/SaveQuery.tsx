import { useLayoutEffect, useRef, useState } from "react";
import type { Profile, Snippet, Tab } from "./core";
import { shortcut } from "./platform";
import { Brand, Modal } from "./ui";

function suggestion(tab: Tab, names: Set<string>) {
  const base = tab.title + " 복사본";
  let title = base,
    i = 2;
  while (names.has(title)) title = base + " " + i++;
  return title;
}

export function SaveQuery({
  profile,
  tab,
  saved,
  query,
  limit,
  copy,
  close,
  save,
}: {
  profile: Profile;
  tab: Tab;
  saved: Snippet[];
  query: string;
  limit: number;
  copy: boolean;
  close: () => void;
  save: (s: Snippet) => boolean;
}) {
  const input = useRef<HTMLInputElement>(null);
  const existing = !!tab.bookmarkId;
  const [asCopy, setAsCopy] = useState(existing && copy);
  const [names] = useState(
    () =>
      new Set(
        saved
          .filter((s) => s.id === tab.id && s.database === tab.database)
          .map((s) => s.label),
      ),
  );
  const [name, setName] = useState(() =>
    asCopy ? suggestion(tab, names) : tab.title,
  );
  const [failed, setFailed] = useState(false);
  const label = name.trim();
  const renamed = existing && !asCopy && label !== tab.title;
  const sameName = asCopy && label === tab.title;
  const db = [profile.name, tab.database].filter(Boolean).join(" · ");
  useLayoutEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, [asCopy]);
  function choose(copy: boolean) {
    if (asCopy === copy) return;
    if (copy && name.trim() === tab.title) setName(suggestion(tab, names));
    else if (!copy) setName(tab.title);
    setAsCopy(copy);
  }
  const valid = !!(label && query.trim() && !sameName);
  return (
    <Modal title="쿼리 저장" close={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!valid) return;
          if (
            save({
              id: profile.id,
              database: tab.database,
              bookmarkId: asCopy ? undefined : tab.bookmarkId,
              query,
              label,
              limit,
              date: Date.now(),
            })
          )
            close();
          else setFailed(true);
        }}
      >
        <section className="modalbody save-query">
          <div className="save-destination">
            <Brand engine={profile.engine} size={16} />
            <span className="ell" title={db}>
              {db}
            </span>
            {existing && (
              <div className="segments" role="group" aria-label="저장 방식">
                <button
                  type="button"
                  aria-pressed={!asCopy}
                  className={asCopy ? "" : "sel"}
                  onClick={() => choose(false)}
                >
                  원본 수정
                </button>
                <button
                  type="button"
                  title={shortcut("다른 이름으로 저장 (⇧ ⌘ S)")}
                  aria-pressed={asCopy}
                  className={asCopy ? "sel" : ""}
                  onClick={() => choose(true)}
                >
                  사본 만들기
                </button>
              </div>
            )}
          </div>
          <input
            aria-label="쿼리 이름"
            placeholder="쿼리 이름"
            autoFocus
            ref={input}
            onFocus={(e) => e.currentTarget.select()}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          {failed ? (
            <p role="alert">
              저장하지 못했습니다. 이 기기의 저장 공간을 확인하세요.
            </p>
          ) : (
            <p>
              {sameName
                ? "원본과 다른 이름을 입력하세요."
                : asCopy
                  ? "원본을 유지하고 이 탭을 사본으로 저장합니다."
                  : renamed
                    ? "원본의 이름과 내용이 함께 변경됩니다."
                    : "이 기기에 쿼리 원문이 저장됩니다. 비밀 값이 포함되어 있는지 확인하세요."}
            </p>
          )}
        </section>
        <footer>
          <small className="saved-limit">
            최대{" "}
            {existing && !asCopy && tab.limit && tab.limit !== limit
              ? tab.limit + " → "
              : ""}
            {limit}행
          </small>
          <span className="spacer" />
          <button type="button" onClick={close}>
            취소
          </button>
          <button className="primary" disabled={!valid}>
            {asCopy ? "사본 저장" : renamed ? "이름 변경 및 저장" : "저장"}
          </button>
        </footer>
      </form>
    </Modal>
  );
}

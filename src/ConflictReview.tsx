import { useState } from "react";
import { Check } from "lucide-react";
import { resolveConflict, type Conflict, type Choices } from "./editConflict";
import type { Doc } from "./core";

export function ConflictReview({
  plan,
  back,
  accept,
}: {
  plan: Conflict;
  back: () => void;
  accept: (merged: Doc) => void;
}) {
  const [choices, setChoices] = useState<Choices>(new Map());
  const overlaps = plan.changes.filter((c) => c.overlap);
  const selecting = overlaps.length > 0;
  if (plan.existing) {
    const entry = plan.changes[0];
    const noun = entry.key === "score" ? "멤버" : "필드";
    return (
      <>
        <section className="modalbody conflict-review">
          <div role="alert">
            같은 {noun}가 이미 있습니다. 아직 저장하지 않았습니다.
          </div>
          <div className="conflict-head">
            <span>{noun}</span>
            <span>현재 DB</span>
            <span>내 입력</span>
          </div>
          <div className="conflict-field">
            <code>{entry.label || '""'}</code>
            <pre>{entry.server}</pre>
            <pre>{entry.draft}</pre>
          </div>
        </section>
        <footer>
          <button type="button" onClick={back} autoFocus>
            돌아가기
          </button>
          <button
            type="button"
            className="primary"
            onClick={() => accept(plan.draft)}
          >
            수정으로 전환
          </button>
        </footer>
      </>
    );
  }
  return (
    <>
      <section className="modalbody conflict-review" data-selecting={selecting}>
        <div role="alert">
          {plan.expiry
            ? plan.changes.length > 1
              ? "편집 중 값과 만료 시간이 변경되어 저장하지 않았습니다."
              : "편집 중 만료 시간이 변경되어 저장하지 않았습니다."
            : "편집 중 값이 변경되어 저장하지 않았습니다."}
        </div>
        <div className="edit-hint">
          {plan.expiry
            ? "만료 시간은 현재 DB를 선택하면 그대로 유지되고, 내 입력을 선택하면 저장할 때부터 적용됩니다."
            : selecting
              ? "같은 항목을 수정한 경우 편집에 사용할 값을 선택하세요."
              : "아래 항목을 최신 값으로 바꾸고 나머지 입력은 유지합니다."}
          {overlaps.some((c) => c.wholeArray) &&
            " 배열은 선택한 쪽의 전체 값으로 교체되어 다른 쪽의 변경이 사라집니다."}
        </div>
        <div className="conflict-head">
          <span>항목</span>
          <span>조회한 값</span>
          <span>현재 DB</span>
          {selecting && <span>내 입력</span>}
        </div>
        {plan.changes.map(
          ({ key, label, overlap, previous, server, draft }) => (
            <div
              key={key}
              role="group"
              aria-label={label}
              className="conflict-field"
            >
              <code>{label}</code>
              <pre>{previous ?? "필드 없음"}</pre>
              {overlap ? (
                (["server", "draft"] as const).map((option) => {
                  const value =
                    (option === "server" ? server : draft) ?? "필드 삭제";
                  const selected = choices.get(key) === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      autoFocus={key === overlaps[0].key && option === "server"}
                      aria-label={
                        (option === "server" ? "현재 DB " : "내 입력 ") + value
                      }
                      aria-pressed={selected}
                      onClick={() =>
                        setChoices(new Map(choices).set(key, option))
                      }
                    >
                      <pre>{value}</pre>
                      {selected && <Check size={14} />}
                    </button>
                  );
                })
              ) : (
                <>
                  <pre>{server ?? "필드 삭제"}</pre>
                  {selecting && <small>—</small>}
                </>
              )}
            </div>
          ),
        )}
      </section>
      <footer>
        <button type="button" onClick={back} autoFocus={!selecting}>
          돌아가기
        </button>
        <button
          type="button"
          className="primary"
          disabled={choices.size !== overlaps.length}
          onClick={() => {
            const merged = resolveConflict(plan, choices);
            if (merged) accept(merged);
          }}
        >
          편집에 반영
        </button>
      </footer>
    </>
  );
}

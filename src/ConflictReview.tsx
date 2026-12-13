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
  const ready = plan.changes.every((c) => !c.overlap || choices.has(c.key));
  return (
    <>
      <section className="modalbody conflict-review">
        <div role="alert">다른 작업에서 값이 변경되어 저장하지 않았습니다.</div>
        <p className="edit-hint">
          {plan.changes.some((c) => c.overlap)
            ? "같은 항목을 수정했습니다. 편집에 사용할 값을 선택하세요."
            : "아래 항목을 최신 값으로 바꾸고 나머지 입력은 유지합니다."}
        </p>
        {plan.changes.map(
          ({ key, label, overlap, previous, server, draft }) => (
            <div
              key={key}
              role="group"
              aria-label={label}
              className="conflict-field"
            >
              <code>{label}</code>
              {overlap ? (
                <>
                  <small>조회한 값</small>
                  <pre>{previous ?? "필드 없음"}</pre>
                  <div className="conflict-choices">
                    {(["server", "draft"] as const).map((option) => (
                      <button
                        type="button"
                        key={option}
                        aria-pressed={choices.get(key) === option}
                        onClick={() =>
                          setChoices(new Map(choices).set(key, option))
                        }
                      >
                        <span>
                          {option === "server" ? "현재 DB" : "내 입력"}
                          {choices.get(key) === option && <Check size={14} />}
                        </span>
                        <pre>
                          {(option === "server" ? server : draft) ??
                            "필드 삭제"}
                        </pre>
                      </button>
                    ))}
                  </div>
                </>
              ) : (
                <>
                  <small>조회한 값</small>
                  <pre>{previous ?? "필드 없음"}</pre>
                  <small>현재 DB</small>
                  <pre>{server ?? "필드 삭제"}</pre>
                </>
              )}
            </div>
          ),
        )}
      </section>
      <footer>
        <button type="button" onClick={back}>
          돌아가기
        </button>
        <button
          type="button"
          className="primary"
          disabled={!ready}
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

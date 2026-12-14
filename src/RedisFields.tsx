import type { Dispatch, SetStateAction } from "react";
import { display, type Doc, type Edit } from "./core";

const kinds = ["string", "hash", "list", "set", "zset", "stream"];
export function initialRedis(edit: Edit) {
  const { mode, row, target, ttl } = edit;
  const kind = mode === "insert" ? "string" : target.object?.kind || "string";
  const existing =
    mode === "update" && row && !["set", "stream"].includes(kind);
  const expiry =
    mode === "insert" || (mode === "ttl" && ttl === -1)
      ? "persist"
      : mode === "ttl"
        ? "seconds"
        : "keep";
  return {
    key: mode === "insert" ? "" : (target.object?.name ?? ""),
    kind,
    value: existing
      ? display(row[["list", "hash"].includes(kind) ? 1 : 0])
      : "",
    field: existing && kind === "hash" ? display(row[0]) : "",
    score: existing && kind === "zset" ? display(row[1]) : "0",
    expiry,
    renew: false,
    seconds: mode === "ttl" && ttl && ttl > 0 ? String(ttl) : "3600",
  };
}
export type RedisState = ReturnType<typeof initialRedis>;

export function expiryBaseline(edit: Edit) {
  if (edit.expiresAt == null)
    throw new Error(
      "만료 시각을 확인할 수 없습니다. Redis의 PEXPIRETIME 권한을 확인하고 다시 조회하세요.",
    );
  return edit.expiresAt;
}

export function redisData(edit: Edit, state: RedisState): Doc {
  const { kind, value, field, score, seconds, expiry } = state;
  const data: Doc = { type: kind };
  if (expiry === "persist" && edit.mode !== "insert") data.ttl = -1;
  if (expiry === "seconds") {
    const ttl = Number(seconds);
    if (!Number.isSafeInteger(ttl) || ttl < 1 || ttl > 9_000_000_000_000)
      throw new Error(
        "만료 시간은 1~9,000,000,000,000초 사이의 정수로 입력하세요.",
      );
    data.ttl = ttl;
  }
  if (data.ttl != null && edit.mode !== "insert")
    data.expiresAt = expiryBaseline(edit);
  if (edit.mode === "ttl") return data;
  if (
    edit.mode === "update" &&
    !edit.row &&
    ["hash", "set", "zset"].includes(kind)
  )
    data.onlyIfAbsent = true;
  // TTL-only changes must not rewrite an old value that may have changed since browsing.
  if (edit.mode === "update" && edit.row && data.ttl != null) {
    const original = initialRedis(edit);
    if (
      value === original.value &&
      field === original.field &&
      score === original.score
    )
      return data;
  }
  if (
    edit.mode === "update" &&
    edit.row?.some((v) => typeof v === "object" && v !== null) &&
    !["stream", "set"].includes(kind)
  ) {
    throw new Error("바이너리 값은 콘솔에서 수정하세요.");
  }
  data.value = value;
  if (kind === "hash" || kind === "stream") data.field = field;
  if (kind === "zset") {
    if (!score.trim() || !Number.isFinite(Number(score)))
      throw new Error("점수를 숫자로 입력하세요.");
    data.score = Number(score);
  }
  if (kind === "list" && edit.row) data.index = edit.row[0];
  return data;
}

export function RedisFields({
  edit,
  state,
  setState,
  invalid,
}: {
  edit: Edit;
  state: RedisState;
  setState: Dispatch<SetStateAction<RedisState>>;
  invalid?: string;
}) {
  const { mode, row, ttl } = edit;
  const { kind } = state;
  const input = (key: Exclude<keyof RedisState, "renew">) => ({
    value: state[key],
    "aria-invalid": invalid === key || undefined,
    spellCheck: false,
    onChange: (event: { target: { value: string } }) =>
      setState((old) => ({
        ...old,
        [key]: event.target.value,
        renew:
          mode === "ttl" &&
          (key === "seconds" ||
            (key === "expiry" && event.target.value === "seconds")),
      })),
  });
  return (
    <div className="edit-redis">
      {mode === "insert" && (
        <div className="edit-redis-line">
          <label>
            키 이름
            <input {...input("key")} placeholder="예) session:1001" required />
          </label>
          <label>
            유형
            <select {...input("kind")}>
              {kinds.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </label>
        </div>
      )}
      {mode !== "ttl" && (
        <>
          {(kind === "hash" || kind === "stream") && (
            <label>
              필드
              <input
                {...input("field")}
                readOnly={kind === "hash" && !!row}
                required
              />
            </label>
          )}
          <label>
            {["set", "zset"].includes(kind)
              ? "멤버"
              : kind === "list" && row
                ? "값 · 인덱스 " + display(row[0])
                : "값"}
            <textarea
              {...input("value")}
              rows={kind === "string" ? 6 : 3}
              readOnly={kind === "zset" && !!row}
            />
          </label>
          {kind === "zset" && (
            <label>
              점수
              <input {...input("score")} type="number" step="any" required />
            </label>
          )}
          {kind === "stream" && (
            <p className="edit-hint">
              현재 시각으로 새 스트림 항목을 추가합니다.
            </p>
          )}
          {kind === "list" && !row && mode === "update" && (
            <p className="edit-hint">목록 끝에 값을 추가합니다.</p>
          )}
          {edit.listPosition && !edit.listPosition.digest && (
            <p className="edit-hint">
              목록 길이와 현재 위치의 값, 주변의 짧은 값만 확인할 수 있습니다.
            </p>
          )}
          {!row &&
            mode === "update" &&
            (kind === "hash" || kind === "zset") && (
              <p className="edit-hint">
                {kind === "hash"
                  ? "같은 필드가 있으면 먼저 기존 값을 보여줍니다."
                  : "같은 멤버가 있으면 먼저 기존 점수를 보여줍니다."}
              </p>
            )}
        </>
      )}
      <div className="edit-redis-line">
        <label>
          만료 시간
          {mode === "ttl" && typeof ttl === "number"
            ? " · 조회 시 " + (ttl === -1 ? "무기한" : ttl + "초")
            : ""}
          <select {...input("expiry")}>
            {mode === "update" && (
              <option value="keep">기존 만료 시간 유지</option>
            )}
            <option value="persist">무기한</option>
            <option value="seconds">초 단위 지정</option>
          </select>
        </label>
        {state.expiry === "seconds" && (
          <label>
            저장 후 만료까지 (초)
            <input
              {...input("seconds")}
              type="number"
              min={1}
              step={1}
              required
            />
          </label>
        )}
      </div>
      <div
        className="ttl-shortcuts"
        role="group"
        aria-label="만료 시간 바로 설정"
      >
        {(
          [
            ["5분", 300],
            ["1시간", 3600],
            ["1일", 86400],
            ["7일", 604800],
          ] as const
        ).map(([label, seconds]) => (
          <button
            key={label}
            type="button"
            aria-pressed={
              state.expiry === "seconds" &&
              (mode !== "ttl" || state.renew) &&
              state.seconds === String(seconds)
            }
            onClick={() =>
              setState((s) => ({
                ...s,
                expiry: "seconds",
                renew: mode === "ttl",
                seconds: String(seconds),
              }))
            }
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

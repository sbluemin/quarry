import { useLayoutEffect, useRef, useState } from "react";
import { api, uid, type Target } from "./core";
import { diagnostic } from "./query-error";
import { Spinner } from "./ui";

export type RowTotal = { value: bigint; at: Date };

// Counting can be much slower than loading one page. It is always explicit
// and has its own cancellation token so the grid stays usable.
export function PageTotal({
  target,
  filter,
  total,
  report,
  notify,
}: {
  target: Target;
  filter: string;
  total?: RowTotal;
  report: (total: RowTotal) => void;
  notify: (message: string) => void;
}) {
  const running = useRef("");
  const [busy, setBusy] = useState(false);
  function cancel() {
    const token = running.current;
    running.current = "";
    if (token) void api.cancel(token).catch(() => {});
  }
  useLayoutEffect(() => cancel, []);

  async function count() {
    if (running.current) {
      cancel();
      setBusy(false);
      return;
    }
    const token = uid();
    running.current = token;
    setBusy(true);
    try {
      const out = await api.run(
        target.id,
        {
          action: "count",
          database: target.database,
          schema: target.object!.schema,
          object: target.object!.name,
          filter,
        },
        token,
      );
      if (running.current !== token) return;
      const n = out.rows[0]?.[0];
      if (
        !/^\d+$/.test(String(n)) ||
        (typeof n === "number" && !Number.isSafeInteger(n))
      )
        throw Error("행 수를 확인할 수 없습니다.");
      report({ value: BigInt(String(n)), at: new Date() });
    } catch (error) {
      if (running.current === token)
        notify("행 수 조회 실패 · " + diagnostic(String(error)).summary);
    } finally {
      if (running.current === token) {
        running.current = "";
        setBusy(false);
      }
    }
  }
  const scope = filter ? "적용된 필터의 전체 행 수" : "전체 행 수";
  return (
    <button
      className="plain page-total"
      title={
        busy
          ? "행 수 조회 대기 취소"
          : total
            ? scope +
              " · " +
              total.at.toLocaleTimeString() +
              " 기준 · 다시 조회"
            : scope + " 조회"
      }
      aria-live="polite"
      onMouseDown={(e) => e.preventDefault()}
      onClick={count}
    >
      {busy ? (
        <>
          <Spinner />
          대기 취소
        </>
      ) : total ? (
        "총 " + total.value.toLocaleString() + "행"
      ) : (
        "전체 행 수"
      )}
    </button>
  );
}

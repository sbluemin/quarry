import { useEffect, useRef, useState } from "react";
import { Channel, invoke, isTauri } from "@tauri-apps/api/core";
import {
  api,
  columnLabel,
  csv,
  pretty,
  records,
  uid,
  type Doc,
  type Engine,
  type GridData,
  type Request,
} from "./core";
import { type Selection } from "./Grid";
import type { ChartModel } from "./chart";
import { QueryPreview } from "./QueryPreview";
import { bounds, rangeData, selectedRows } from "./resultState";
import { ErrorBox, Modal, Spinner } from "./ui";

type Props = {
  name: string;
  id: string;
  data: GridData;
  documents?: Doc[];
  chart?: ChartModel;
  groupName?: string;
  selection?: Selection;
  request?: Request;
  total?: bigint;
  onCountChanged?: () => void;
  stale: boolean;
  engine: Engine;
  pendingFilter: boolean;
  busy: (v: boolean) => void;
  close: () => void;
  notify: (message: string) => void;
};

export function ExportDialog({
  name,
  id,
  data,
  documents,
  chart,
  groupName,
  selection,
  request,
  total,
  onCountChanged,
  stale,
  engine,
  pendingFilter,
  busy,
  close,
  notify,
}: Props) {
  const selected = selectedRows(data, selection);
  const area = selection?.anchor && selected ? bounds(selection) : undefined;
  const hasChart = !!chart?.count;
  const [scope, setScope] = useState(
    area ? "cells" : hasChart ? "chart" : "page",
  );
  const [saving, setSaving] = useState(false);
  const [canceling, setCanceling] = useState(false);
  const [progress, setProgress] = useState<number>();
  const [error, setError] = useState("");
  const job = useRef("");
  useEffect(
    () => () => {
      if (job.current) void api.cancel(job.current).catch(() => {});
    },
    [],
  );
  async function cancel() {
    if (!saving) return close();
    if (!job.current || canceling) return;
    setCanceling(true);
    try {
      await api.cancel(job.current);
    } catch (e) {
      setCanceling(false);
      setError(String(e));
    }
  }
  async function save(format: "csv" | "json") {
    if (saving) return;
    setError("");
    setSaving(true);
    setProgress(undefined);
    busy(true);
    let saved: number | null = null;
    try {
      if (scope === "all" && request) {
        const token = uid();
        job.current = token;
        const progress = isTauri()
          ? new Channel<number>((count) => {
              if (job.current === token) setProgress(count);
            })
          : null;
        saved = await invoke<number | null>("export_all", {
          id,
          job: token,
          request,
          name,
          format,
          progress,
        });
      } else {
        const range = scope === "selection" ? selected : undefined;
        const page =
          scope === "chart" && chart
            ? chart.toGrid()
            : scope === "cells" && selection
              ? rangeData(data, selection)
              : range
                ? {
                    columns: data.columns,
                    documentMode: data.documentMode,
                    rows: data.rows.slice(range.start, range.stop),
                  }
                : data;
        // Whole documents belong only to the page and whole-row scopes.
        // A rectangular selection must not leak fields outside its columns.
        const original = scope === "page" || scope === "selection";
        const contents =
          format === "csv"
            ? csv(page)
            : pretty(
                original && documents
                  ? documents.slice(range?.start, range?.stop)
                  : records(page),
              );
        const file = scope === "chart" ? name + "-chart" : name;
        if (await api.export(file, format, contents)) saved = page.rows.length;
      }
    } catch (e) {
      setError(String(e));
    } finally {
      job.current = "";
      busy(false);
      setSaving(false);
      setCanceling(false);
    }
    if (saved != null) {
      const changed = full && total != null && total !== BigInt(saved);
      if (changed) onCountChanged?.();
      notify(
        (changed ? "직전 집계 " + total.toLocaleString() + "행 · 실제 " : "") +
          saved.toLocaleString() +
          (scope === "chart" ? "개 그룹을 " : "행을 ") +
          (format === "csv" ? "CSV로" : "JSON으로") +
          " 저장했습니다.",
      );
      close();
    }
  }
  const full = scope === "all" && !!request;
  const duplicate = data.columns.some((c) => c.originalName != null);
  const preview = full
    ? request.filter || request.query
    : pendingFilter
      ? request?.filter
      : undefined;
  return (
    <Modal title="결과 내보내기" close={cancel}>
      <section className="modalbody export-body">
        <label>
          저장 범위
          <select
            disabled={saving}
            value={scope}
            onChange={(e) => {
              setScope(e.target.value);
              setError("");
            }}
          >
            {area && (
              <option value="cells">
                선택 영역 · {(area.bottom - area.top + 1).toLocaleString()}행 ×{" "}
                {(area.right - area.left + 1).toLocaleString()}열
                {area.left === area.right
                  ? " (" + columnLabel(data.columns[area.left].name) + ")"
                  : ""}
              </option>
            )}
            {hasChart && (
              <option value="chart">
                차트 집계 · {chart.count.toLocaleString()}그룹
              </option>
            )}
            <option value="page">
              {groupName
                ? "그룹 원본 · " + groupName
                : chart
                  ? "원본 데이터"
                  : "현재 페이지"}{" "}
              · {data.rows.length.toLocaleString()}행
            </option>
            {selected && (
              <option value="selection">
                선택한 행 · {(selected.stop - selected.start).toLocaleString()}
                행
              </option>
            )}
            {request && (
              <option value="all">
                {request.filter ? "필터 결과 전체" : "전체 결과"}
                {total != null &&
                  " · 직전 집계 " + total.toLocaleString() + "행"}
              </option>
            )}
          </select>
        </label>
        {(stale ||
          pendingFilter ||
          full ||
          scope === "selection" ||
          scope === "chart") && (
          <p>
            {stale && <strong>이전 실행 결과입니다. </strong>}
            {pendingFilter && <strong>입력 중인 필터는 제외됩니다. </strong>}
            {full
              ? request.action === "execute"
                ? "쿼리의 행 제한을 유지하고 다시 조회합니다."
                : "적용된 조건과 정렬로 처음부터 다시 조회합니다."
              : scope === "selection"
                ? "선택한 행의 모든 열을 저장합니다."
                : scope === "chart" && chart
                  ? "현재 페이지 전체 그룹 · " +
                    columnLabel(chart.columns[chart.group].name) +
                    "별 " +
                    chart.measure
                  : preview
                    ? "마지막으로 적용한 조건을 사용합니다."
                    : null}
          </p>
        )}
        {preview && (
          <QueryPreview
            engine={engine}
            text={preview}
            filter={request?.action === "browse"}
          />
        )}
        {duplicate && <small>이름이 같은 열은 _2, _3을 붙여 구분합니다.</small>}
        <ErrorBox error={error} />
      </section>
      <footer>
        {saving ? (
          <>
            <span className="export-progress" role="status">
              <Spinner />
              {canceling
                ? "취소 중"
                : progress == null
                  ? "저장 준비 중"
                  : progress.toLocaleString() + "행 처리 중"}
            </span>
            <span className="spacer" />
            {full && (
              <button disabled={canceling} onClick={cancel}>
                내보내기 취소
              </button>
            )}
          </>
        ) : (
          <>
            <button
              title="수식으로 인식될 수 있는 텍스트 앞에 작은따옴표를 붙입니다."
              onClick={() => save("csv")}
            >
              CSV 저장
            </button>
            <button className="primary" onClick={() => save("json")}>
              JSON 저장
            </button>
          </>
        )}
      </footer>
    </Modal>
  );
}

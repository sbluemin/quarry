import {
  columnLabel,
  display,
  type Column,
  type Doc,
  type GridData,
} from "./core";
import { chartTotals } from "./grid-summary";
import { mongoFields } from "./mongoFields";
import type { ChartSettings } from "./resultState";

// Keep document fields selectable without changing the underlying table.
// Expanding arrays would duplicate a row's amount, so never unwind them.
export function chartColumns(data: GridData, documents?: Doc[]) {
  if (!data.documentMode || !documents?.length) return data.columns;
  const names = new Set(data.columns.map((c) => c.name));
  const nested = mongoFields(data.columns, documents, false).filter(
    (c) =>
      c.name.includes(".") &&
      !names.has(c.name) &&
      c.kind !== "array" &&
      c.kind !== "object",
  );
  return [...data.columns, ...nested];
}

export function suggestedLabel(columns: Column[], group: number) {
  const field = columns[group];
  if (!field) return;
  const path =
    field.kind === "object"
      ? field.name + ".name"
      : field.name.replace(/\._?id$/i, ".name");
  if (path === field.name) return;
  const label = columns.findIndex(
    (c) => c.name === path && c.kind === "string",
  );
  return label === -1 ? undefined : label;
}

function readColumn(data: GridData, columns: Column[], index: number) {
  if (index < data.columns.length) return (row: unknown[]) => row[index];
  const [root, ...path] = columns[index].name.split(".");
  const base = data.columns.findIndex((c) => c.name === root);
  return (row: unknown[]) => {
    let value = row[base];
    for (const key of path) {
      if (
        !value ||
        typeof value !== "object" ||
        Array.isArray(value) ||
        !Object.hasOwn(value, key)
      )
        return undefined;
      value = (value as Doc)[key];
    }
    return value;
  };
}

export function buildChart(
  data: GridData,
  columns: Column[],
  settings: ChartSettings,
) {
  const { group, metric, label, ascending } = settings;
  const grouped = readColumn(data, columns, group);
  const amount = metric === -1 ? null : readColumn(data, columns, metric);
  const name = label == null ? null : readColumn(data, columns, label);
  const values = data.rows.map((row) => [
    grouped(row),
    amount?.(row),
    name?.(row),
  ]);
  const result = chartTotals(
    values,
    0,
    amount ? 1 : -1,
    ascending,
    data.documentMode,
    name ? 2 : undefined,
  );
  const measure = amount ? columns[metric].name + " 합계" : "행 수";
  const labels = result.bars.map(
    (bar) =>
      display(bar.label ?? bar.value) ||
      (bar.value === undefined ? "(필드 없음)" : "(비어 있음)"),
  );
  const bars = result.bars.map((bar, i) => {
    const raw = display(bar.value);
    const text = labels[i];
    const repeated = labels.indexOf(text) !== labels.lastIndexOf(text);
    const suffix = raw.length <= 10 ? raw : "…" + raw.slice(-6);
    const sameSuffix =
      repeated &&
      result.bars.some(
        (other, j) =>
          j !== i &&
          labels[j] === text &&
          display(other.value).slice(-6) === raw.slice(-6),
      );
    return {
      ...bar,
      caption: text,
      suffix: repeated ? (sameSuffix ? "#" + (i + 1) : suffix) : "",
      title: bar.label == null ? text : text + " · " + raw,
    };
  });
  function toGrid(): GridData {
    return {
      columns: [
        columns[group],
        ...(label == null ? [] : [columns[label]]),
        { name: measure, kind: "number" },
      ],
      rows: result.groups().map(({ value, label: caption, total }) => {
        const n = Number(total);
        // JSON numbers are safe only when the integer is represented exactly.
        const exact =
          Number.isSafeInteger(n) && String(n) === total ? n : total;
        return label == null ? [value, exact] : [value, caption, exact];
      }),
      documentMode: data.documentMode,
    };
  }
  return {
    ...result,
    bars,
    columns,
    group,
    measure: amount ? columnLabel(columns[metric].name) + " 합계" : measure,
    toGrid,
    rowCount: data.rows.length,
    documentMode: data.documentMode,
  };
}

export type ChartModel = ReturnType<typeof buildChart>;

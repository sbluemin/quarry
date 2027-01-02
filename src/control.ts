import { Channel, invoke } from "@tauri-apps/api/core";
import { useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import {
  redis,
  type Profile,
  type Tab,
  type Target,
  type BrowseSettings,
} from "./core";
import { beginCue } from "./controlCue";

type Shell = {
  profiles: Profile[];
  tabs: Tab[];
  tab?: Tab;
  dirty: Record<string, boolean>;
  busy: Record<string, boolean>;
  select: (t: Tab) => void;
  closeTab: (t: Tab) => void;
  open: (
    target: Target,
    browse?: BrowseSettings,
    independent?: boolean,
  ) => string;
  openConsole: (target: Target, text: string) => void;
};
type Step = [string, ...(string | number)[]];
type Event = { id: string; steps: Step[]; tab?: string } | { cancel: string };
type Pane = {
  id: string;
  busy: boolean;
  pending: boolean;
  issue: string;
  summary: object;
  selection: unknown;
  apply: (settings: Partial<BrowseSettings>) => void;
  act: (step: Step) => void | Promise<unknown>;
  cancel: () => void;
  root: HTMLElement | null;
};
let current: Pane | undefined;
export function useControlPane(active: boolean, pane: Pane) {
  useLayoutEffect(() => {
    if (!active) return;
    current = pane;
    return () => {
      if (current === pane) current = undefined;
    };
  });
}
export function check(ok: unknown, error: string): asserts ok {
  if (!ok) throw Error(error);
}
// Lowercase = required, uppercase = optional. s: text, f: clearable filter, n: positive integer.
const forms = new Map(
  Object.entries({
    state: "",
    tabs: "",
    selection: "",
    open: "ssSS",
    console: "sS",
    switch: "s",
    close: "",
    filter: "f",
    sort: "sS",
    focus: "s",
    select: "nN",
    inspect: "N",
    page: "s",
    chart: "",
    copy: "",
    export: "",
    edit: "s",
    run: "",
    find: "s",
  }),
);
export function valid(step: Step) {
  if (!Array.isArray(step)) return false;
  const [op, ...args] = step,
    form = forms.get(op);
  return (
    form !== undefined &&
    args.length <= form.length &&
    [...form].every((c, i) => {
      const a = args[i];
      if (a === undefined) return c === c.toUpperCase();
      if (c.toLowerCase() === "n")
        return Number.isSafeInteger(a) && Number(a) > 0;
      return (
        typeof a === "string" && (c === "f" || !!a.trim()) && !a.includes("\0")
      );
    }) &&
    (op !== "sort" || [undefined, "asc", "desc"].includes(args[1] as string))
  );
}
// Wait for workspace mounting or the real DB job, never for the cursor.
const wait = () => new Promise((resolve) => setTimeout(resolve, 12));
const info = (t: Tab) => ({
  tab: t.uid,
  connection: t.id,
  db: t.database,
  object: t.object?.name,
  schema: t.object?.schema || undefined,
});
async function execute(
  shell: () => Shell,
  steps: Step[],
  signal: AbortSignal,
  tab?: string,
) {
  let i = 0,
    expected = shell().tab?.uid,
    owner: Pane | undefined;
  const cue = beginCue(),
    extra: Record<string, unknown> = {};
  function guard() {
    check(!signal.aborted, "Interrupted");
    check(!document.hidden, "Show the Quarry window");
    check(shell().tab?.uid === expected, "Tab changed");
    check(
      !document.querySelector("dialog[open], [role=menu], .cell-menu"),
      "Finish the open dialog or menu",
    );
  }
  function point(selector: string, label: string, input = false) {
    const id = expected;
    cue.show(
      () =>
        current?.id === id
          ? (current?.root?.querySelector(selector) ?? null)
          : null,
      label,
      input,
    );
  }
  async function settle() {
    while (expected && (!current || current.id !== expected || current.busy)) {
      owner = current?.id === expected ? current : undefined;
      guard();
      await wait();
    }
    owner = undefined;
    check(!signal.aborted, "Interrupted");
    check(!document.hidden, "Show the Quarry window");
    check(shell().tab?.uid === expected, "Tab changed");
  }
  try {
    check(!tab || tab === expected, "Active tab changed");
    // A malformed filter must not accidentally open an unfiltered table.
    const invalid = steps.findIndex((step) => !valid(step));
    if (invalid >= 0) {
      i = invalid;
      throw Error("Invalid step");
    }
    for (; i < steps.length; i++) {
      guard();
      const s = shell(),
        t = s.tab,
        step = steps[i];
      const [op, a, b, c, d] = step;
      if (op === "tabs") {
        extra.tabs = s.tabs.map(info);
        continue;
      }
      if (op === "state") continue;
      if (op === "switch") {
        const target = s.tabs.find((v) => v.uid === a);
        check(target, "Unknown tab");
        expected = target.uid;
        flushSync(() => s.select(target));
        check(!current?.busy, "Target busy");
      } else if (
        op === "console" ||
        op === "open" ||
        op === "filter" ||
        op === "sort"
      ) {
        const opening = op === "open" || op === "console";
        const matches = opening
          ? s.profiles.filter((p) => p.id === a || p.name === a)
          : s.profiles.filter((p) => p.id === t?.id);
        const p =
          matches.find((p) => p.id === a) ??
          (matches.length === 1 ? matches[0] : undefined);
        check(p, "Unknown or ambiguous connection");
        const database = String((op === "console" ? b : c) ?? p.database);
        if (op === "console") {
          flushSync(() => s.openConsole({ id: p.id, database }, ""));
          expected = shell().tab?.uid;
        } else {
          const settings: Partial<BrowseSettings> = {};
          let last = op === "open" ? i : i - 1;
          while (last + 1 < steps.length) {
            const next = steps[last + 1];
            if (!["filter", "sort"].includes(next[0])) break;
            if (next[0] === "filter")
              settings.filter = String(next[1]).trim().replace(/\r?\n/g, " ");
            else {
              settings.sort = String(next[1]);
              settings.desc = next[2] === "desc";
            }
            last++;
          }
          check(
            !redis(p.engine) || !Object.keys(settings).length,
            "No Redis filters or sort",
          );
          if (op === "open") {
            const schema = String(
              d ??
                (p.engine === "postgresql"
                  ? "public"
                  : p.engine === "sqlserver"
                    ? "dbo"
                    : ""),
            );
            const object = {
              name: String(b),
              schema,
              kind: p.engine === "mongodb" ? "collection" : "table",
            };
            flushSync(() => {
              expected = s.open(
                { id: p.id, database, object },
                { filter: "", ...settings },
                true,
              );
            });
          } else {
            check(
              current && current.id === expected && !current.busy,
              "No idle workspace",
            );
            flushSync(() => current!.apply(settings));
          }
          await settle();
          if (op === "open" && last === i) point(".worktop strong", "표 열기");
          if (settings.filter !== undefined)
            point(".filter .cm-content", "조건 입력", true);
          if (settings.sort)
            point(
              "[role=columnheader][aria-sort=" +
                (settings.desc ? "descending" : "ascending") +
                "]",
              settings.desc ? "내림차순" : "오름차순",
            );
          if (current?.issue) {
            const issue = current.issue;
            const key =
              settings.sort && issue.includes(settings.sort)
                ? "sort"
                : settings.filter !== undefined
                  ? "filter"
                  : op;
            for (let k = last; k > i; k--)
              if (steps[k][0] === key) {
                i = k;
                break;
              }
          }
          check(!current?.issue, current?.issue || "Load failed");
          i = last;
          continue;
        }
      } else {
        const pane = current;
        check(
          t && pane && pane.id === expected && !pane.busy,
          "No idle workspace",
        );
        if (op === "close") {
          check(
            !s.dirty[t.uid] && !s.busy[t.uid] && !t.pinned && !pane.pending,
            "Protected tab or unsaved changes",
          );
          check(i === steps.length - 1, "Close must be last");
          flushSync(() => s.closeTab(t));
          expected = shell().tab?.uid;
          continue;
        }
        if (op === "selection") {
          extra.selection = pane.selection;
          continue;
        }
        if (op === "export")
          check(i === steps.length - 1, "Export must be last");
        if (op === "run") point(".console-actions .primary", "실행");
        if (op === "inspect" && !a)
          point("[role=gridcell][aria-selected=true]", "상세");
        if (op === "copy") point("[role=gridcell][aria-selected=true]", "복사");
        if (op === "chart") point('[aria-label="차트"]', "차트");
        if (op === "page")
          point(
            a === "next"
              ? '[aria-label="다음 페이지"]'
              : '[aria-label="이전 페이지"]',
            "페이지",
          );
        owner = pane;
        const result = flushSync(() => pane.act(step));
        await settle();
        if (result) {
          const issue = await result;
          check(!issue, String(issue));
          guard();
        }
        if (op === "edit") point(".cm-content", "쿼리 입력", true);
        if (op === "find") point(".page-find input", "찾기", true);
        if (op === "select" || (op === "inspect" && a))
          point(
            '[data-grid-row="' +
              (Number(a) - 1) +
              '"][data-grid-col="' +
              (Number(b ?? 1) - 1) +
              '"]',
            "선택",
          );
        if (op === "focus")
          point(
            a === "grid"
              ? "[role=gridcell][aria-selected=true]"
              : ".cm-content",
            "포커스",
            a === "editor",
          );
        if (op === "run" || op === "page" || op === "find")
          check(!current?.issue, current?.issue || "Failed");
        continue;
      }
      await settle();
      const id = expected;
      cue.show(
        () =>
          shell().tab?.uid === id
            ? document.querySelector(".tab.active .tab-label")
            : null,
        op === "switch" ? "탭 전환" : "콘솔",
      );
    }
    cue.finish("완료");
    const t = shell().tab;
    return {
      done: i,
      ...(t ? info(t) : { tab: null }),
      ...(current?.id === expected ? current?.summary : {}),
      ...extra,
    };
  } catch (e) {
    if (signal.aborted && owner?.busy && owner.id === expected) owner.cancel();
    cue.finish(signal.aborted ? "중단" : "멈춤", true);
    return {
      step: i + 1,
      error: signal.aborted
        ? "Interrupted"
        : (e instanceof Error ? e.message : String(e)).slice(0, 200),
      tab: expected,
    };
  }
}

export function useWindowControl(shell: Shell) {
  const latest = useRef(shell);
  useLayoutEffect(() => {
    latest.current = shell;
  });
  const [enabled, setEnabled] = useState(false);
  const running = useRef<
    { id: string; controller: AbortController } | undefined
  >(undefined);
  async function toggle() {
    const events = new Channel<Event>();
    events.onmessage = async (event) => {
      if ("cancel" in event) {
        if (running.current?.id === event.cancel)
          running.current.controller.abort();
        return;
      }
      const { id, steps } = event;
      if (running.current)
        return void invoke("window_reply", { id, result: { error: "Busy" } });
      const controller = new AbortController();
      running.current = { id, controller };
      function stop(e: globalThis.Event) {
        if (!e.isTrusted) return;
        if (e instanceof KeyboardEvent && e.key === "Escape") {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        controller.abort();
      }
      const inputs = ["keydown", "pointerdown", "wheel", "beforeinput", "blur"];
      for (const name of inputs)
        window.addEventListener(name, stop, name !== "blur");
      const timeout = setTimeout(() => controller.abort(), 55000);
      try {
        const result = await execute(
          () => latest.current,
          steps,
          controller.signal,
          event.tab,
        );
        void invoke("window_reply", { id, result });
      } finally {
        clearTimeout(timeout);
        for (const name of inputs)
          window.removeEventListener(name, stop, name !== "blur");
        running.current = undefined;
      }
    };
    if (enabled) running.current?.controller.abort();
    await invoke("window_control", { events, enabled: !enabled });
    setEnabled(!enabled);
  }
  return { enabled, toggle };
}

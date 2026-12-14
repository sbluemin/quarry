import { useEffect, useRef, type PointerEvent as ReactPointer } from "react";
import {
  memberKey,
  moveMember,
  reorderSection,
  type Member,
  type Section,
} from "./sections";
import type { SourceSections } from "./useSections";

type Target = Section | Member;
type Item = { row: HTMLElement; target: Target; section: Section };

// Keep drag local to the WebView. Native file-drop handlers on Windows can
// intercept HTML5 drag events. A simple click must still expand the node.
export function sectionItem(
  node: Element | null,
  groups: SourceSections,
): Item | undefined {
  const row = node?.closest<HTMLElement>("[data-organize]");
  if (!row) return;
  const section = groups.sections.find((s) => s.id === row.dataset.bucket);
  if (!section) return;
  const id = row.dataset.profile;
  const target = id
    ? row.dataset.db
      ? { id, database: row.dataset.db }
      : { id }
    : section;
  return { row, section, target };
}

export function stepWithin(groups: SourceSections, item: Item, delta: number) {
  const { target, section } = item;
  if ("members" in target) {
    groups.update(reorderSection(groups.sections, target.id, delta));
    return;
  }
  const i = section.members.findIndex(
    (m) => memberKey(m) === memberKey(target),
  );
  if (i < 0 || i + delta < 0 || i + delta >= section.members.length) return;
  const members = [...section.members];
  members.splice(i, 1);
  members.splice(i + delta, 0, target);
  groups.update(
    groups.sections.map((s) => (s === section ? { ...s, members } : s)),
  );
}

export function useSectionDrag(groups: SourceSections) {
  const cancel = useRef<() => void>(undefined);
  useEffect(() => () => cancel.current?.(), []);
  return (e: ReactPointer<HTMLDivElement>) => {
    if (e.button || !e.isPrimary || e.ctrlKey) return;
    const button = (e.target as Element).closest<HTMLElement>(
      "button.node,.section-toggle,.section-shortcut",
    );
    const source = sectionItem(button, groups);
    if (!button || !source) return;
    const { target } = source;
    if ("members" in target && !target.id) return;
    const tree = e.currentTarget;
    const x = e.clientX,
      y = e.clientY;
    cancel.current?.();
    let dragging = false;
    let current: HTMLElement | undefined;
    let drop: (() => void) | undefined;
    let frame = 0;
    let lastY = y,
      lastX = x;
    const badge = document.createElement("span");
    badge.className = "section-moving";
    badge.setAttribute("aria-hidden", "true");

    function refresh() {
      if (current) delete current.dataset.drop;
      current = undefined;
      drop = undefined;
      const under = document.elementFromPoint(lastX, lastY);
      const within = under && tree.contains(under);
      const dest = within ? sectionItem(under, groups) : undefined;
      let hint = "";
      if (dest && dest.row !== source!.row) {
        const bucket = dest.section;
        if ("members" in target) {
          const from = groups.sections.indexOf(target);
          const to = Math.min(
            groups.sections.indexOf(bucket),
            groups.sections.length - 2,
          );
          if (from !== to) {
            hint =
              to < from
                ? bucket.name + " 앞"
                : groups.sections[to].name + " 뒤";
            drop = () =>
              groups.update(
                reorderSection(groups.sections, target.id, to - from),
              );
          }
        } else if (!target.database || bucket.id) {
          const i = bucket.members.findIndex(
            (m) =>
              m.id === dest.row.dataset.profile &&
              m.database === dest.row.dataset.db,
          );
          const bounds = dest.row.getBoundingClientRect();
          const after = i >= 0 && lastY > bounds.top + bounds.height / 2;
          const before =
            i >= 0 ? bucket.members[i + (after ? 1 : 0)] : undefined;
          if (!before || memberKey(before) !== memberKey(target)) {
            hint = bucket.name + (i < 0 ? "" : after ? " · 아래" : " · 위");
            drop = () =>
              groups.update(
                moveMember(
                  groups.sections,
                  target,
                  bucket.id,
                  before,
                  source!.row.classList.contains("shortcut-row")
                    ? source!.section.id
                    : undefined,
                ),
              );
          }
        }
        if (drop) {
          current = dest.row;
          current.dataset.drop = "true";
        }
      }
      badge.hidden = !drop;
      if (drop) {
        badge.textContent = hint;
        badge.style.left =
          Math.max(
            5,
            Math.min(innerWidth - badge.offsetWidth - 5, lastX + 12),
          ) + "px";
        badge.style.top = Math.min(innerHeight - 35, lastY + 14) + "px";
      }
      const rect = tree.getBoundingClientRect();
      const dy = lastY < rect.top + 25 ? -9 : lastY > rect.bottom - 25 ? 9 : 0;
      if (within && dy) {
        const was = tree.scrollTop;
        tree.scrollTop += dy;
        if (tree.scrollTop !== was) frame = requestAnimationFrame(refresh);
      }
    }
    function move(event: PointerEvent) {
      if (event.pointerId !== e.pointerId) return;
      lastX = event.clientX;
      lastY = event.clientY;
      if (!dragging) {
        if (Math.hypot(lastX - x, lastY - y) < 6) return;
        dragging = true;
        tree.dataset.moving = "";
        source!.row.dataset.dragging = "true";
        document.body.appendChild(badge);
      }
      event.preventDefault();
      cancelAnimationFrame(frame);
      refresh();
    }
    function suppress(event: MouseEvent) {
      event.preventDefault();
      event.stopPropagation();
    }
    function cleanup() {
      cancelAnimationFrame(frame);
      delete tree.dataset.moving;
      delete source!.row.dataset.dragging;
      if (current) delete current.dataset.drop;
      badge.remove();
      window.removeEventListener("pointermove", move, true);
      window.removeEventListener("pointerup", up, true);
      window.removeEventListener("pointercancel", cleanup);
      window.removeEventListener("keydown", esc, true);
      window.removeEventListener("blur", cleanup);
      cancel.current = undefined;
    }
    function up(event: PointerEvent) {
      if (event.pointerId !== e.pointerId) return;
      cleanup();
      if (!dragging) return;
      window.addEventListener("click", suppress, true);
      window.setTimeout(
        () => window.removeEventListener("click", suppress, true),
        0,
      );
      drop?.();
    }
    function esc(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopPropagation();
      cleanup();
    }
    cancel.current = cleanup;
    window.addEventListener("pointermove", move, true);
    window.addEventListener("pointerup", up, true);
    window.addEventListener("pointercancel", cleanup);
    window.addEventListener("keydown", esc, true);
    window.addEventListener("blur", cleanup);
  };
}

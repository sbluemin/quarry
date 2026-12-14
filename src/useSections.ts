import { useMemo, useState } from "react";
import { load, save, type Profile } from "./core";
import {
  moveMember,
  sectionFor,
  sectionsFor,
  sectionsKey,
  type Section,
} from "./sections";

export function useSections(
  profiles: Profile[],
  notify: (message: string) => void,
) {
  const [raw, setRaw] = useState<unknown>(() => load(sectionsKey, []));
  const sections = useMemo(() => sectionsFor(raw, profiles), [raw, profiles]);
  const owner = useMemo(() => {
    const groups = new Map<string, Section>();
    for (const s of sections)
      for (const m of s.members) if (!m.database) groups.set(m.id, s);
    return groups;
  }, [sections]);
  function update(next: Section[]) {
    setRaw(next);
    if (!save(sectionsKey, next))
      notify("섹션 배치를 이 기기에 저장하지 못했습니다.");
  }
  function expand(id: string) {
    const section = owner.get(id);
    if (section?.collapsed)
      update(
        sections.map((s) => (s === section ? { ...s, collapsed: false } : s)),
      );
  }
  function saved(id: string, sectionId: string, newTarget: boolean) {
    let next = sections;
    if (newTarget)
      next = next.map((s) => ({
        ...s,
        members: s.members.filter((m) => m.id !== id || !m.database),
      }));
    const prev = sectionFor(next, { id });
    if (prev?.id !== sectionId) next = moveMember(next, { id }, sectionId);
    else if (prev.collapsed)
      next = next.map((s) => (s === prev ? { ...s, collapsed: false } : s));
    if (next !== sections) update(next);
  }
  function forget(id: string) {
    update(
      sections.map((s) => ({
        ...s,
        members: s.members.filter((m) => m.id !== id),
      })),
    );
  }
  return { sections, owner, update, expand, saved, forget };
}
export type SourceSections = ReturnType<typeof useSections>;

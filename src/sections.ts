import type { Profile } from "./core";

// A member references a saved connection. An optional database makes it a
// shortcut into that connection, without duplicating any profile or secrets.
export type Member = { id: string; database?: string };
export type Section = {
  id: string;
  name: string;
  collapsed: boolean;
  members: Member[];
};
export const unfiled = "미분류";
export const sectionsKey = "sourceSections.v1";
export const memberKey = (m: Member) => JSON.stringify([m.id, m.database]);
export const sameMember = (a: Member, b: Member) =>
  a.id === b.id && a.database === b.database;
export const hasMember = (s: Section, member: Member) =>
  s.members.some((m) => sameMember(m, member));
export const sectionFor = (sections: Section[], member: Member) =>
  sections.find((s) => hasMember(s, member));
export const foldedName = (name: string) =>
  name.trim().normalize("NFKC").toLowerCase();

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

// The last section is a virtual fallback. Damaged preferences, a new profile,
// or a removed section must never hide a saved connection.
export function sectionsFor(
  input: unknown,
  profiles: Pick<Profile, "id">[],
): Section[] {
  const result: Section[] = [];
  const ids = new Set(profiles.map((p) => p.id));
  const assigned = new Set<string>();
  const names = new Set([foldedName(unfiled)]),
    seen = new Set<string>();
  function read(value: unknown, shortcuts: boolean) {
    const members: Member[] = [];
    const pins = new Set<string>();
    if (Array.isArray(value))
      for (const entry of value) {
        if (
          !record(entry) ||
          typeof entry.id !== "string" ||
          !ids.has(entry.id)
        )
          continue;
        const item: Member = { id: entry.id };
        if (entry.database !== undefined) {
          if (
            !shortcuts ||
            typeof entry.database !== "string" ||
            !entry.database
          )
            continue;
          item.database = entry.database;
        }
        const k = memberKey(item);
        // A connection owns a single live tree. Shortcuts are local to each
        // section, so e.g. support and accounting can share the same DB.
        const seenKeys = item.database ? pins : assigned;
        if (seenKeys.has(k)) continue;
        seenKeys.add(k);
        members.push(item);
      }
    return members;
  }
  const stored = Array.isArray(input) ? input.filter(record) : [];
  for (const row of stored) {
    if (
      typeof row.id !== "string" ||
      !row.id ||
      seen.has(row.id) ||
      typeof row.name !== "string"
    )
      continue;
    const name = row.name.trim(),
      folded = foldedName(name);
    if (!name || names.has(folded)) continue;
    seen.add(row.id);
    names.add(folded);
    result.push({
      id: row.id,
      name,
      collapsed: row.collapsed === true,
      members: read(row.members, true),
    });
  }
  const other = stored.find((row) => row.id === "");
  const members = read(other?.members, false);
  for (const id of ids)
    if (!assigned.has(memberKey({ id }))) members.push({ id });
  result.push({
    id: "",
    name: unfiled,
    collapsed: !!result.length && other?.collapsed === true,
    members,
  });
  return result;
}

export function moveMember(
  sections: Section[],
  member: Member,
  to: string,
  before?: Member,
  from?: string,
) {
  if (
    !sections.some((s) => s.id === to) ||
    (member.database && !to) ||
    (before && sameMember(member, before))
  )
    return sections;
  return sections.map((s) => {
    // Only an explicit drag moves an existing shortcut. A menu selection
    // adds one without disturbing any other section's copy.
    if (member.database && s.id !== to && s.id !== from) return s;
    const members = s.members.filter((m) => !sameMember(m, member));
    if (s.id === to) {
      const i = before ? members.findIndex((m) => sameMember(before, m)) : -1;
      members.splice(i === -1 ? members.length : i, 0, member);
      return { ...s, collapsed: false, members };
    }
    return members.length === s.members.length ? s : { ...s, members };
  });
}

export function removeShortcut(
  sections: Section[],
  member: Member,
  id: string,
) {
  if (!member.database) return sections;
  return sections.map((s) =>
    s.id === id
      ? { ...s, members: s.members.filter((m) => !sameMember(m, member)) }
      : s,
  );
}

export function reorderSection(sections: Section[], id: string, delta: number) {
  const i = sections.findIndex((s) => s.id === id);
  if (!id || i < 0 || i + delta < 0 || i + delta >= sections.length - 1)
    return sections;
  const result = [...sections];
  result.splice(i, 1);
  result.splice(i + delta, 0, sections[i]);
  return result;
}

export function putSection(sections: Section[], entry: Section) {
  const old = sections.find((s) => s.id === entry.id);
  const keys = new Set(entry.members.map(memberKey));
  const removed =
    old?.members.filter((m) => !m.database && !keys.has(memberKey(m))) ?? [];
  const result = sections.map((s) => {
    if (s.id === entry.id) return entry;
    const members = s.members.filter(
      (m) => m.database || !keys.has(memberKey(m)),
    );
    if (!s.id) members.push(...removed);
    return { ...s, members };
  });
  if (!old) result.splice(result.length - 1, 0, entry);
  return result;
}

export function deleteSection(sections: Section[], id: string) {
  const section = sections.find((s) => s.id === id);
  if (!id || !section) return sections;
  return sections
    .filter((s) => s.id !== id)
    .map((s) =>
      s.id
        ? s
        : {
            ...s,
            collapsed: false,
            members: [
              ...s.members,
              ...section.members.filter((m) => !m.database),
            ],
          },
    );
}

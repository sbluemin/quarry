import { describe, expect, it } from "vitest";
import {
  deleteSection,
  memberKey,
  moveMember,
  putSection,
  removeShortcut,
  reorderSection,
  sectionFor,
  sectionsFor,
  type Section,
} from "./sections";

const one = { id: "1" },
  two = { id: "2" },
  three = { id: "3" };
const profiles = [one, two, three];
const pin = { ...one, database: "0" };
const first: Section = {
  id: "a",
  name: "업무",
  collapsed: false,
  members: [two, one],
};
const last: Section = {
  id: "b",
  name: "개인",
  collapsed: true,
  members: [pin],
};
const layout = () => sectionsFor([first, last], profiles);

describe("Local source sections", () => {
  it("recovers all surviving profiles exactly once from damaged preferences and stores only references", () => {
    const saved = sectionsFor(
      [
        null,
        3,
        { id: "a" },
        {
          ...first,
          name: "  ABC  ",
          members: [
            null,
            { id: "4" },
            two,
            two,
            { ...one, password: "secret", host: "forbidden" },
            { ...two, database: [] },
            pin,
            pin,
          ],
        },
        { ...last, name: "ａｂＣ", members: [three] },
        { ...last, name: "미분류" },
        { ...last, id: "a" },
        { id: "", collapsed: true, members: [two, three, pin] },
      ],
      profiles,
    );
    expect(saved).toEqual([
      { ...first, name: "ABC", members: [two, one, pin] },
      { id: "", name: "미분류", collapsed: true, members: [three] },
    ]);
    expect(sectionsFor(saved, [two, three])[0].members).toEqual([two]);
    expect(sectionsFor("bad", profiles)[0].members).toEqual(profiles);
  });
  it("treats shortcuts to the same DB on different hosts and the source itself as separate items", () => {
    const pin2 = { ...two, database: "0" };
    const moved = moveMember(
      moveMember(layout(), pin2, "b", pin),
      one,
      "b",
      pin,
    );
    expect(moved[1]).toEqual({
      ...last,
      collapsed: false,
      members: [pin2, one, pin],
    });
    expect(sectionFor(moved, one)?.name).toBe("개인");
    const unpinned = removeShortcut(moved, pin, "b");
    expect(unpinned.map((s) => s.members)).toEqual([
      [two],
      [pin2, one],
      [three],
    ]);
    expect(new Set([one, pin, pin2, { id: "1:0" }].map(memberKey)).size).toBe(
      4,
    );
    expect(moveMember(unpinned, one, "missing")).toBe(unpinned);
  });
  it("keeps assignments stable on rename and never discards a connection when a section is edited or removed", () => {
    const updated = putSection(layout(), {
      ...first,
      name: "작업",
      members: [one, three],
    });
    expect(updated.map((s) => s.members)).toEqual([[one, three], [pin], [two]]);
    const added = putSection(updated, {
      ...first,
      id: "c",
      members: [pin, three],
    });
    expect(added.map((s) => s.members)).toEqual([
      [one],
      [pin],
      [pin, three],
      [two],
    ]);
    const next = deleteSection(added, "c");
    expect(next.map((s) => s.members)).toEqual([[one], [pin], [two, three]]);
    expect(deleteSection(next, "")).toBe(next);
    expect(sectionsFor(next, profiles)).toEqual(next);
  });
  it("shares DB shortcuts, but removes or drags just the requested copy", () => {
    const shared = moveMember(layout(), pin, "a");
    const restored = sectionsFor(shared, profiles);
    expect(restored.map((s) => s.members)).toEqual([
      [two, one, pin],
      [pin],
      [three],
    ]);
    expect(removeShortcut(restored, pin, "a")).toEqual(layout());
    expect(
      moveMember(restored, pin, "b", undefined, "a").map((s) => s.members),
    ).toEqual([[two, one], [pin], [three]]);
    expect(moveMember(restored, pin, "")).toBe(restored);
  });
  it("pins the unfiled section last, and reveals every connection after the final group is removed", () => {
    const start = layout();
    expect(reorderSection(start, "a", -1)).toBe(start);
    expect(reorderSection(start, "b", 1)).toBe(start);
    expect(reorderSection(start, "a", 1).map((s) => s.id)).toEqual([
      "b",
      "a",
      "",
    ]);
    expect(deleteSection(deleteSection(start, "a"), "b")).toEqual([
      { id: "", name: "미분류", collapsed: false, members: [three, two, one] },
    ]);
  });
});

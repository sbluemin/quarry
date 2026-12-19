// Only top-level records have this two-space indentation. Escaped newlines
// inside a string and commas inside arrays or embedded objects stay intact.
export function jsonEntries(text: string) {
  return text === "[]" ? [] : text.slice(2, -2).split(/,\n(?=  \{)/);
}

export function singleRecord(record: string) {
  return record.replace(/^  /gm, "");
}

export type LiteralSearch = (
  text: string,
  from?: number,
) => { start: number; end: number } | undefined;

// Pasting a whole field can exceed the engine's RegExp compilation limit.
// Keep the same Unicode case folding and source offsets at every length.
export function literalSearch(
  needle: string,
  sensitive = false,
): LiteralSearch | undefined {
  if (!needle) return;
  const chunks =
    needle.length <= 2048 ? [needle] : needle.match(/[\s\S]{1,2048}/gu)!;
  const [head, ...rest] = chunks.map(
    (part) =>
      new RegExp(
        part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        sensitive ? "gu" : "giu",
      ),
  );
  return (text, from = 0) => {
    search: while (from + needle.length <= text.length) {
      head.lastIndex = from;
      const first = head.exec(text);
      if (!first || first.index + needle.length > text.length) return;
      let end = head.lastIndex;
      for (const part of rest) {
        part.lastIndex = end;
        const next = part.exec(text);
        if (!next) return;
        if (next.index !== end) {
          // No earlier start can have this part in the required position.
          from = first.index + (next.index - end);
          if (text.codePointAt(from - 1)! > 0xffff) from++;
          continue search;
        }
        end = part.lastIndex;
      }
      return { start: first.index, end };
    }
  };
}

// Store cumulative counts, not a DOM node or a result object per character.
export function jsonMatches(
  entries: string[],
  needle: string,
  sensitive: boolean,
) {
  const find = literalSearch(needle, sensitive);
  if (!find) return;
  let count = 0;
  const ends = entries.map((entry) => {
    for (let hit = find(entry); hit; hit = find(entry, hit.end)) count++;
    return count;
  });
  return {
    count,
    at(index: number) {
      if (index < 0 || index >= count) return;
      const row = ends.findIndex((end) => end > index);
      const within = index - (ends[row - 1] ?? 0);
      let match = find(entries[row]);
      for (let i = 0; i < within && match; i++)
        match = find(entries[row], match.end);
      if (match) return { row, col: 0, match };
    },
  };
}

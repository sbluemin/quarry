// Only top-level records have this two-space indentation. Escaped newlines
// inside a string and commas inside arrays or embedded objects stay intact.
export function jsonEntries(text: string) {
  return text === "[]" ? [] : text.slice(2, -2).split(/,\n(?=  \{)/);
}

export function singleRecord(record: string) {
  return record.replace(/^  /gm, "");
}

export function literalPattern(needle: string, flags = "iu") {
  return new RegExp(needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), flags);
}

// Store cumulative counts, not a DOM node or a result object per character.
// RegExp indices refer to the original UTF-16 string even for case folding.
export function jsonMatches(
  entries: string[],
  needle: string,
  sensitive: boolean,
) {
  if (!needle) return;
  const re = literalPattern(needle, sensitive ? "gu" : "giu");
  let count = 0;
  const ends = entries.map((entry) => {
    while (re.exec(entry)) count++;
    return count;
  });
  return {
    count,
    at(index: number) {
      if (index < 0 || index >= count) return;
      const row = ends.findIndex((end) => end > index);
      const within = index - (ends[row - 1] ?? 0);
      re.lastIndex = 0;
      for (let i = 0; i < within; i++) re.exec(entries[row]);
      const token = re.exec(entries[row]);
      if (!token) return;
      return { row, col: 0, match: { start: token.index, end: re.lastIndex } };
    },
  };
}

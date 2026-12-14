import type { ReactNode } from "react";
import "./search-preview.css";

export type TextHit = { start: number; end: number };

// The matching fragment takes priority over surrounding text in a narrow cell.
// Keep the original value outside the preview for copying, editing and sorting.
export function CellMatch({ text, hit }: { text: string; hit: TextHit }) {
  const { start, end } = hit;
  return (
    <span className="cell-match">
      <span dir="rtl">
        <bdi dir="ltr">{text.slice(Math.max(start - 240, 0), start)}</bdi>
      </span>
      <mark>{text.slice(start, Math.min(end, start + 600))}</mark>
      <span>{text.slice(end, end + 240)}</span>
    </span>
  );
}

function snippetHits(text: string, terms: string[]) {
  const lower = text.toLowerCase();
  const hits: TextHit[] = [];
  for (const term of terms) {
    if (!term) continue;
    const start = lower.indexOf(term);
    if (start >= 0) hits.push({ start, end: start + term.length });
  }
  return hits.sort((a, b) => a.start - b.start || b.end - a.end);
}

// Navigation and the excerpt must point to the same part of the script.
export function snippetHit(text: string, terms?: string[]) {
  return terms?.[0] ? snippetHits(text, terms).at(-1) : undefined;
}

// Show enough context to distinguish similar queries. When several words
// match, prefer a later term over a common opening like SELECT.
export function snippetPreview(text: string, terms: string[]): ReactNode {
  if (!terms[0]) return text.slice(0, 240);
  const hits = snippetHits(text, terms);
  if (!hits.length) return text.slice(0, 240);
  let from = Math.max(0, hits.at(-1)!.start - 12);
  // Keep a nearby whole word such as WHERE at the start of the preview.
  const partial = /(?:^|\s)(\S{1,6})$/.exec(
    text.slice(Math.max(0, from - 8), from),
  );
  if (partial) from -= partial[1].length;
  const end = from + 240;
  const parts: ReactNode[] = from ? ["…"] : [];
  for (const hit of hits) {
    if (hit.start < from) continue;
    parts.push(text.slice(from, hit.start));
    parts.push(
      <mark key={hit.start}>
        {text.slice(hit.start, Math.min(end, hit.end))}
      </mark>,
    );
    from = hit.end;
  }
  if (from < end) parts.push(text.slice(from, end));
  return parts;
}

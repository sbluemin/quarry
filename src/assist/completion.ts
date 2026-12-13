import { autocompletion, type Completion } from "@codemirror/autocomplete";
import { redis, type Column } from "../core";
import { mongoAssist, mongoFilterAssist, redisAssist } from "./nosql";
import { sqlAssist } from "./sql";
import { whereAssist } from "./where";
import type { AssistCatalog } from "./types";

// Line icons share the scale and stroke of the console toolbar. Each list
// item is plain DOM owned by CodeMirror, not a separate React root.
const symbols: Record<string, string> = {
  class: "M3 4H21V20H3Z M3 9H21 M10 9V20",
  namespace:
    "M4 6a8 3 0 1 0 16 0a8 3 0 1 0-16 0M4 6V18a8 3 0 0 0 16 0V6M4 12a8 3 0 0 0 16 0",
  property: "M7 3H17V21H7Z M7 9H17",
  keyword: "M4 5V19 M12 5L4 13 M7 10L13 19 M16 16L18 19L21 14",
  function: "M4 20Q9 22 10 16L12 8Q13 2 18 4 M6 12H17",
  snippet: "M9 5H5V19H9 M15 5H19V19H15 M10 12H14",
  variable: "M14 10a5 5 0 1 0 0-.1 M14 10L3 21 M6 18L9 21 M9 15L11 17",
};
function icon({ type, detail }: Completion) {
  const symbol = detail?.includes("PK") ? "variable" : (type ?? "");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "assist-icon assist-" + symbol);
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", symbols[symbol] ?? symbols.keyword);
  svg.appendChild(path);
  return svg;
}

function source(catalog: AssistCatalog, columns?: Column[]) {
  const { engine } = catalog;
  if (columns)
    return engine === "mongodb"
      ? mongoFilterAssist(columns)
      : whereAssist(engine, columns);
  if (redis(engine)) return redisAssist(catalog);
  return engine === "mongodb" ? mongoAssist(catalog) : sqlAssist(catalog);
}

export function completion(
  catalog: AssistCatalog,
  autoAssist: boolean,
  columns?: Column[],
) {
  return autocompletion({
    override: [source(catalog, columns)],
    activateOnTyping: autoAssist,
    activateOnTypingDelay: 90,
    filterStrict: true,
    compareCompletions: (a, b) =>
      (a.type === "class" && b.type === "class"
        ? a.label.length - b.label.length
        : 0) || a.label.localeCompare(b.label),
    interactionDelay: 0,
    icons: false,
    addToOptions: [{ position: 20, render: icon }],
    maxRenderedOptions: 60,
  });
}

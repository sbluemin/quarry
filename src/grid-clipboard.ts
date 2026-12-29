import { display, exactNumber, type GridData } from "./core";

// Plain single-cell copies preserve the original text. For rectangular
// selections quote embedded delimiters and guard spreadsheet formula prefixes.
export function tsv(data: GridData, includeHeader = false) {
  function field(value: unknown, kind?: string) {
    let text = display(value);
    if (!exactNumber(value, kind) && /^(\s*[=+@-]|[\t\r])/.test(text))
      text = "'" + text;
    return /["\t\r\n]/.test(text)
      ? '"' + text.replaceAll('"', '""') + '"'
      : text;
  }
  const lines = data.rows.map((row) =>
    row
      .map((v, i) =>
        field(v, data.documentMode ? undefined : data.columns[i]?.kind),
      )
      .join("\t"),
  );
  if (includeHeader)
    lines.unshift(data.columns.map((c) => field(c.name)).join("\t"));
  return lines.join("\n");
}

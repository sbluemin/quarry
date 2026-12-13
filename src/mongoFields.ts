import type { Column, Doc } from "./core";

const bsonTypes: Record<string, string> = {
  $numberInt: "int32",
  $numberLong: "int64",
  $numberDecimal: "decimal128",
  $numberDouble: "double",
  $oid: "objectId",
  $date: "date",
  $binary: "binary",
  $timestamp: "timestamp",
};

export function mongoKind(value: unknown): string {
  if (value == null) return "null";
  if (Array.isArray(value)) return "array";
  if (typeof value !== "object") return typeof value;
  const keys = Object.keys(value);
  if (keys.length === 1 && Object.hasOwn(bsonTypes, keys[0])) {
    return bsonTypes[keys[0]];
  }
  return "object";
}

// Dotted paths are hints, never additional grid columns. Bound both the
// traversal and retained metadata; an array can be arbitrarily large.
export function mongoFields(
  columns: Column[],
  documents: Doc[],
  throughArrays = true,
) {
  const fields = new Map<string, Column>();
  const usable = (k: string) =>
    k && !k.startsWith("$") && !k.includes(".") && k.length <= 256;
  for (const col of columns) {
    if (usable(col.name)) fields.set(col.name, col);
    if (fields.size >= 256) return [...fields.values()];
  }
  let remaining = 4096;
  function collect(value: unknown, prefix: string, depth: number) {
    if (!value || typeof value !== "object" || depth > 6) return;
    if (Array.isArray(value)) {
      if (!throughArrays) return;
      for (const item of value.slice(0, 12)) {
        if (--remaining < 0) return;
        collect(item, prefix, depth + 1);
      }
      return;
    }
    for (const k in value) {
      if (--remaining < 0 || fields.size >= 256) return;
      if (!Object.hasOwn(value, k) || !usable(k)) continue;
      const name = prefix ? prefix + "." + k : k;
      if (name.length > 256) continue;
      const child = (value as Doc)[k];
      if (prefix && (!fields.has(name) || fields.get(name)?.kind === "null"))
        fields.set(name, { name, kind: mongoKind(child) });
      collect(child, name, depth + 1);
    }
  }
  for (const doc of documents) {
    collect(doc, "", 0);
    if (remaining <= 0 || fields.size >= 256) break;
  }
  return [...fields.values()];
}

import { api, sql, type Column, type DbObject, type Profile } from "../core";
import type { AssistCatalog } from "./types";

// The explorer replaces objects on refresh. Open consoles using the same
// connection and snapshot can share a single metadata request per table.
type Description = {
  profile: Profile;
  database: string;
  pending: Promise<Column[]>;
  columns?: Column[];
};
const descriptions = new WeakMap<DbObject, Description>();

// A collection has no fixed schema. Remember field names and types from
// previous results, without reading additional documents or storing values.
const fields = new WeakMap<Profile, Map<string, Column[]>>();
const key = (db: string, name: string) => JSON.stringify([db, name]);
export function rememberFields(
  profile: Profile,
  database: string,
  collection: string,
  columns: Column[],
) {
  if (profile.engine !== "mongodb" || !columns.length) return;
  const cache = fields.get(profile) ?? new Map<string, Column[]>();
  const label = key(database, collection);
  const names = new Map<string, Column>();
  for (const column of [...columns, ...(cache.get(label) ?? [])]) {
    if (!names.has(column.name)) names.set(column.name, column);
    if (names.size === 256) break;
  }
  cache.delete(label);
  cache.set(label, [...names.values()]);
  if (cache.size > 64) cache.delete(cache.keys().next().value!);
  fields.set(profile, cache);
}

export function createAssistCatalog(
  profile: Profile,
  database: string,
  objects: DbObject[] = [],
): AssistCatalog {
  const { engine } = profile;
  function description(object: DbObject) {
    const item = descriptions.get(object);
    return item?.profile === profile && item.database === database
      ? item
      : undefined;
  }
  const cached = (object: DbObject) =>
    engine === "mongodb"
      ? fields.get(profile)?.get(key(database, object.name))
      : description(object)?.columns;
  return {
    engine,
    database,
    objects,
    cached,
    async columns(object) {
      if (!objects.includes(object)) return [];
      if (!sql(engine) || !database) return cached(object) ?? [];
      const known = description(object);
      if (known) return known.pending;
      const item: Description = {
        profile,
        database,
        pending: api
          .run(profile.id, {
            action: "describe",
            database,
            schema: object.schema,
            object: object.name,
          })
          .then((out) => out.columns)
          // Avoid hammering restricted metadata until the next tree refresh.
          .catch(() => [])
          .then((columns) => (item.columns = columns)),
      };
      descriptions.set(object, item);
      return item.pending;
    },
  };
}

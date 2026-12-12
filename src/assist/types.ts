import type { Column, DbObject, Engine } from "../core";

export type AssistCatalog = {
  engine: Engine;
  database: string;
  objects: DbObject[];
  columns: (object: DbObject) => Promise<Column[]>;
  cached: (object: DbObject) => Column[] | undefined;
};

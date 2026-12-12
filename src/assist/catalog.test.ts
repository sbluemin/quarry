import { afterEach, expect, it, vi } from "vitest";
import { api, initialProfile, type Output } from "../core";
import { createAssistCatalog, rememberFields } from "./catalog";

const field = { name: "id", kind: "int", primary: true };
const table = { name: "orders", kind: "table", schema: "dbo" };
afterEach(() => {
  vi.restoreAllMocks();
});

it("shares one describe across consoles, retaining database and schema boundaries", async () => {
  const run = vi
    .spyOn(api, "run")
    .mockResolvedValue({ columns: [field] } as Output);
  const profile = { ...initialProfile("sqlserver"), id: "dev" };
  const a = createAssistCatalog(profile, "demo", [table]);
  const b = createAssistCatalog(profile, "demo", [table]);
  await Promise.all([a.columns(table), b.columns(table)]);
  expect(run).toHaveBeenCalledTimes(1);
  expect(run).toHaveBeenCalledWith("dev", {
    action: "describe",
    database: "demo",
    schema: "dbo",
    object: "orders",
  });
  expect(b.cached(table)).toEqual([field]);
  expect(
    createAssistCatalog(profile, "other", [table]).cached(table),
  ).toBeUndefined();
  expect(
    createAssistCatalog({ ...profile }, "demo", [table]).cached(table),
  ).toBeUndefined();
  expect(await a.columns({ ...table, schema: "foreign" })).toEqual([]);
  expect(run).toHaveBeenCalledTimes(1);
});

it("retries denied metadata only after the explorer snapshot is refreshed", async () => {
  const run = vi
    .spyOn(api, "run")
    .mockRejectedValueOnce("denied")
    .mockResolvedValue({ columns: [field] } as Output);
  const profile = initialProfile();
  const a = createAssistCatalog(profile, "demo", [table]);
  expect(await a.columns(table)).toEqual([]);
  expect(await a.columns(table)).toEqual([]);
  const fresh = { ...table };
  expect(
    await createAssistCatalog(profile, "demo", [fresh]).columns(fresh),
  ).toEqual([field]);
  expect(run).toHaveBeenCalledTimes(2);
});

it("learns document fields from this profile and collection only, with no live reads", async () => {
  const run = vi.spyOn(api, "run");
  const profile = initialProfile("mongodb");
  const a = createAssistCatalog(profile, "demo", [table]);
  rememberFields(profile, "demo", "orders", [field]);
  rememberFields(profile, "demo", "orders", [
    { name: "buyer", kind: "string" },
  ]);
  expect((await a.columns(table)).map((c) => c.name)).toEqual(["buyer", "id"]);
  expect(a.cached({ ...table, name: "customers" })).toBeUndefined();
  expect(
    createAssistCatalog(profile, "other", [table]).cached(table),
  ).toBeUndefined();
  expect(
    createAssistCatalog({ ...profile }, "demo", [table]).cached(table),
  ).toBeUndefined();
  expect(run).not.toHaveBeenCalled();
});

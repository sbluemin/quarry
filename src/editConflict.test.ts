import { expect, test } from "vitest";
import { isConflict, prepareConflict, resolveConflict } from "./editConflict";
import type { Edit } from "./core";

const row: Edit = {
  mode: "update",
  target: { id: "a", database: "demo" },
  columns: ["id", "stock", "name", "note"].map((name) => ({
    name,
    kind: "",
    primary: name === "id",
  })),
  row: [22, 12, "A", null],
};
const remote = { id: 22, stock: 7, name: "A", note: null };

test("latest SQL baseline retains unrelated server fields and a NULL to empty edit", () => {
  const plan = prepareConflict("mysql", row, { name: "B", note: "" }, remote)!;
  expect(plan.changes.map((c) => c.key)).toEqual(["stock"]);
  expect(plan.latest.row).toEqual([22, 7, "A", null]);
  expect(resolveConflict(plan, new Map())).toEqual({
    ...remote,
    name: "B",
    note: "",
  });
  expect(row.row).toEqual([22, 12, "A", null]);
});

test("conflicting SQL changes require a choice for every differing field, converging edits do not", () => {
  const plan = prepareConflict(
    "sqlserver",
    row,
    { stock: "8", name: "B", note: "" },
    { ...remote, name: "C", note: "" },
  )!;
  expect(plan.changes.map((c) => c.overlap)).toEqual([true, true, false]);
  expect(resolveConflict(plan, new Map([["stock", "server"]]))).toBeUndefined();
  expect(
    resolveConflict(
      plan,
      new Map([
        ["stock", "server"],
        ["name", "draft"],
      ]),
    ),
  ).toEqual({ ...remote, name: "B", note: "" });
  const same = prepareConflict("mariadb", row, { stock: "7" }, remote)!;
  expect(same.changes[0].overlap).toBe(false);
  expect(resolveConflict(same, new Map())).toEqual(remote);
});

test("unsafe identities, incompatible columns and unrelated errors never enable a retry", () => {
  expect(
    prepareConflict("mysql", row, {}, { ...remote, id: 23 }),
  ).toBeUndefined();
  expect(prepareConflict("mysql", row, {}, { id: 22 })).toBeUndefined();
  expect(
    prepareConflict(
      "mongodb",
      { ...row, doc: { _id: "one" } },
      {},
      { _id: "two" },
    ),
  ).toBeUndefined();
  expect(isConflict("QUARRY_EDIT_CONFLICT")).toBe(false);
  expect(isConflict({ code: "QUARRY_EDIT_CONFLICT", current: null })).toBe(
    false,
  );
});

test("MongoDB keeps typed additions, remote and local deletions, and handles keys on Object.prototype", () => {
  const doc = {
    _id: { $oid: "abc" },
    a: true,
    b: "yes",
    c: null,
    item: { price: 2 },
    ["__proto__"]: false,
  };
  const server = {
    _id: doc._id,
    b: "yes",
    c: null,
    item: { price: 3 },
    added: { $numberLong: "9223372036854775807" },
    ["__proto__"]: true,
  };
  const draft = {
    _id: doc._id,
    a: true,
    c: null,
    item: { price: 4 },
    addedByMe: "ok",
    ["__proto__"]: false,
  };
  const plan = prepareConflict("mongodb", { ...row, doc }, draft, server)!;
  expect(plan.changes.filter((c) => c.overlap).map((c) => c.key)).toEqual([
    "item",
  ]);
  const result = resolveConflict(plan, new Map([["item", "draft"]]))!;
  expect(result).toStrictEqual({
    _id: doc._id,
    c: null,
    item: draft.item,
    added: server.added,
    addedByMe: "ok",
    ["__proto__"]: true,
  });
  expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
});

test("Redis scores use the latest baseline and keep the member identity intact", () => {
  const old = {
    ...row,
    target: {
      ...row.target,
      object: { schema: "", name: "top", kind: "zset" },
    },
    row: ["A", 3],
    columns: [
      { name: "member", kind: "" },
      { name: "score", kind: "" },
    ],
  };
  const plan = prepareConflict(
    "redisCluster",
    old,
    { value: "A", score: 12, ttl: -1 },
    { score: "0" },
  )!;
  expect(plan.latest.row).toEqual(["A", "0"]);
  expect(resolveConflict(plan, new Map([["score", "draft"]]))).toEqual({
    score: "12",
  });
});

test("a matching write skips a second review unless a Redis expiry is still pending", () => {
  const current = {
    ...row,
    target: {
      ...row.target,
      object: { schema: "", name: "key", kind: "string" },
    },
    row: ["other"],
    columns: [{ name: "value", kind: "" }],
  };
  const server = { value: "new" };
  expect(prepareConflict("redis", current, server, server)?.converged).toBe(
    true,
  );
  expect(
    prepareConflict("redis", current, { ...server, ttl: 30 }, server)
      ?.converged,
  ).toBe(false);
  expect(prepareConflict("mysql", row, { stock: "7" }, remote)?.converged).toBe(
    true,
  );
  expect(
    prepareConflict("mysql", row, { stock: "7", name: "안녕" }, remote)
      ?.converged,
  ).toBe(false);
});

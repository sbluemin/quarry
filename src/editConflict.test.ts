import { expect, test } from "vitest";
import { isConflict, prepareConflict, resolveConflict } from "./editConflict";
import type { Edit } from "./core";
import { documentChanges } from "./documentChanges";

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
    "item.price",
  ]);
  const result = resolveConflict(plan, new Map([["item.price", "draft"]]))!;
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

test("MongoDB reconciles separate phone records only when identities remain distinct and aligned", () => {
  const phones = [
    { type: "업무", number: "555-01" },
    { type: "집", number: "555-02" },
  ];
  const doc = { _id: 4, phones };
  const server = {
    ...doc,
    phones: [phones[0], { ...phones[1], number: "555-65" }],
  };
  const draft = {
    ...doc,
    phones: [{ ...phones[0], number: "555-98" }, phones[1]],
  };
  const plan = prepareConflict("mongodb", { ...row, doc }, draft, server)!;
  expect(plan.changes.map((c) => c.key)).toEqual(["phones[1].number"]);
  expect(resolveConflict(plan, new Map())).toEqual({
    ...doc,
    phones: [draft.phones[0], server.phones[1]],
  });
  const both = prepareConflict("mongodb", { ...row, doc }, draft, {
    ...doc,
    phones: [{ ...phones[0], number: "555-03" }, server.phones[1]],
  })!;
  expect(both.changes.filter((c) => c.overlap).map((c) => c.key)).toEqual([
    "phones[0].number",
  ]);
  for (const alternative of [
    [...server.phones].reverse(),
    server.phones.slice(0, 1),
    [server.phones[1], server.phones[1]],
  ]) {
    const conflict = prepareConflict("mongodb", { ...row, doc }, draft, {
      ...doc,
      phones: alternative,
    })!;
    expect(conflict.changes).toMatchObject([
      { key: "phones", wholeArray: true, overlap: true },
    ]);
    expect(resolveConflict(conflict, new Map())).toBeUndefined();
  }
});

test("MongoDB keeps local and remote siblings and treats wrappers and ambiguous arrays as indivisible", () => {
  const doc = {
    _id: "ID",
    customer: { city: "서울", name: "Kim", phone: "1" },
    items: [{ qty: 1 }, { qty: 2 }],
    amount: { $numberLong: "9007199254740993" },
  };
  const draft = {
    ...doc,
    customer: { city: "대구", name: "Park", phone: "1" },
    items: [{ qty: 2 }, { qty: 2 }],
    amount: { $numberLong: "9007199254740998" },
  };
  const server = {
    ...doc,
    customer: { name: "Lee", city: "서울", phone: "2" },
    items: [{ qty: 1 }, { qty: 4 }],
    amount: { $numberLong: "9007199254740994" },
  };
  const reordered = prepareConflict("mongodb", { ...row, doc }, draft, server)!;
  expect(reordered.changes[0].key).toBe("customer");
  server.customer = { ...doc.customer, name: "Lee", phone: "2" };
  const plan = prepareConflict("mongodb", { ...row, doc }, draft, server)!;
  expect(plan.changes.filter((c) => c.overlap).map((c) => c.key)).toEqual([
    "customer.name",
    "items",
    "amount",
  ]);
  const choices = new Map([
    ["customer.name", "draft"],
    ["items", "server"],
    ["amount", "draft"],
  ] as const);
  const result = resolveConflict(plan, choices)!;
  expect(result).toStrictEqual({
    ...draft,
    customer: { ...draft.customer, phone: "2" },
    items: server.items,
  });
  expect(draft.customer.phone).toBe("1");
  expect(documentChanges(doc, draft).map((c) => c.name)).toEqual([
    "customer.city",
    "customer.name",
    "items[0].qty",
    "amount",
  ]);
});
test("MongoDB distinguishes dotted keys and nested removals from missing and prototype properties", () => {
  const doc = {
    _id: 1,
    "a.b": 1,
    a: { b: 2, c: 4, ["__proto__"]: { key: "old" } },
  };
  const server = {
    _id: 1,
    "a.b": 3,
    a: { c: 4, ["__proto__"]: { key: "new" } },
  };
  const draft = {
    _id: 1,
    "a.b": 1,
    a: { b: 3, c: 5, ["__proto__"]: { key: "old" } },
  };
  const plan = prepareConflict("mongodb", { ...row, doc }, draft, server)!;
  expect(plan.changes.map((c) => c.label)).toEqual([
    '["a.b"]',
    "a.b",
    "a.__proto__.key",
  ]);
  expect(resolveConflict(plan, new Map())).toBeUndefined();
  const result = resolveConflict(plan, new Map([["a.b", "server"]]))!;
  expect(result).toStrictEqual({ ...server, a: { ...server.a, c: 5 } });
  expect(Object.getPrototypeOf(result.a)).toBe(Object.prototype);
});

test("a Redis expiration-only edit can keep the latest absolute deadline or explicitly replace it", () => {
  const edit = { ...row, mode: "ttl" as const, ttl: 300, expiresAt: 800000 };
  const db = { ttl: 598, expiresAt: 1100000 };
  const plan = prepareConflict("redis", edit, { ttl: 3600 }, db)!;
  expect(plan.latest.expiresAt).toBe(db.expiresAt);
  expect(plan.latest.ttl).toBe(db.ttl);
  expect(plan.expiry).toBe(true);
  expect(resolveConflict(plan, new Map())).toBeUndefined();
  expect(resolveConflict(plan, new Map([["ttl", "server"]]))).toEqual({});
  expect(resolveConflict(plan, new Map([["ttl", "draft"]]))).toEqual({
    ttl: 3600,
  });
});

test("Redis entry and expiry conflicts require two independent choices from the same baseline", () => {
  const edit: Edit = {
    ...row,
    target: {
      ...row.target,
      object: { name: "basket", kind: "hash", schema: "" },
    },
    ttl: 300,
    expiresAt: 800000,
    columns: [
      { name: "field", kind: "" },
      { name: "value", kind: "" },
    ],
    row: ["ttl", "old"],
  };
  const db = { ttl: 599, expiresAt: 1100000, value: "external" };
  const data = { field: "ttl", value: "mine", ttl: -1 };
  const plan = prepareConflict("redisCluster", edit, data, db)!;
  expect(plan.latest.row).toEqual(["ttl", "external"]);
  expect(plan.latest.expiresAt).toBe(db.expiresAt);
  expect(plan.changes.map((change) => change.label)).toEqual([
    "ttl",
    "만료 시간",
  ]);
  expect(resolveConflict(plan, new Map([["ttl", "server"]]))).toBeUndefined();
  expect(
    resolveConflict(
      plan,
      new Map([
        ["ttl", "server"],
        ["value", "draft"],
      ]),
    ),
  ).toEqual({ value: "mine" });
  expect(
    resolveConflict(
      plan,
      new Map([
        ["ttl", "draft"],
        ["value", "server"],
      ]),
    ),
  ).toEqual({ value: "external", ttl: -1 });
  const add = prepareConflict(
    "redis",
    { ...edit, row: undefined },
    { ...data, onlyIfAbsent: true },
    db,
  )!;
  expect(add.changes.filter((c) => c.overlap)).toHaveLength(2);
  expect(
    resolveConflict(
      add,
      new Map([
        ["ttl", "server"],
        ["value", "draft"],
      ]),
    ),
  ).toEqual({ value: "mine" });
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

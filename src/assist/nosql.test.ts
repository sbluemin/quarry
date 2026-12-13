import { describe, expect, it } from "vitest";
import {
  CompletionContext,
  hasNextSnippetField,
  type CompletionSource,
} from "@codemirror/autocomplete";
import {
  EditorState,
  type TransactionSpec,
  Transaction,
} from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import type { AssistCatalog } from "./types";
import {
  mongoAssist,
  mongoFilterAssist,
  redisAssist,
  redisKeyType,
  redisOptions,
} from "./nosql";

const weird = '따 옴"표\\키\n\x01';
const catalog: AssistCatalog = {
  engine: "mongodb",
  database: "db",
  objects: ["orders", weird].map((name) => ({
    name,
    schema: "",
    kind: "collection",
  })),
  columns() {
    throw Error("Typing must never read documents or keys");
  },
  cached: (obj) =>
    obj.name === "orders"
      ? [
          { name: "status", kind: "string" },
          { name: "${x}", kind: "number" },
        ]
      : undefined,
};
const keys = [
  { name: "inventory:SKU-104", kind: "hash" },
  { name: "session:1000", kind: "string" },
  { name: weird, kind: "string" },
].map((o) => ({ ...o, schema: "" }));
const mongo = mongoAssist(catalog);
const redis = redisAssist({ ...catalog, engine: "redis", objects: keys });
const cluster = redisAssist({
  ...catalog,
  engine: "redisCluster",
  objects: keys,
});

// Run real CodeMirror transactions without a browser or a live database.
async function complete(
  source: CompletionSource,
  marked: string | EditorState,
  explicit = false,
) {
  let state =
    typeof marked === "string"
      ? EditorState.create({
          doc: marked.replace("|", ""),
          selection: { anchor: marked.indexOf("|") },
        })
      : marked;
  const pos = state.selection.main.head;
  const result = await source(new CompletionContext(state, pos, explicit));
  return {
    labels: result?.options.map((o) => o.label) ?? [],
    get state() {
      return state;
    },
    apply(label: string) {
      const option = result?.options.find((o) => o.label === label);
      if (!result || !option) throw Error("Missing option " + label);
      const { from, to = pos } = result;
      if (typeof option.apply === "function") {
        option.apply(
          {
            state,
            dispatch(spec: Transaction | TransactionSpec) {
              state = (spec instanceof Transaction ? spec : state.update(spec))
                .state;
            },
          } as EditorView,
          option,
          from,
          to,
        );
      } else
        state = state.update({
          changes: { from, to, insert: option.apply ?? label },
        }).state;
      return state.doc.toString();
    },
  };
}

describe("MongoDB JSON completion", () => {
  it("keeps the filter tab stop when accepting a collection in a find snippet", async () => {
    const start = await complete(mongo, "fi|");
    start.apply("find");
    const selected = await complete(
      mongo,
      start.state.update(start.state.replaceSelection("ord")).state,
    );
    expect(JSON.parse(selected.apply("orders")).find).toBe("orders");
    expect(hasNextSnippetField(selected.state)).toBe(true);
  });
  it("expands a command in a blank console or the first property", async () => {
    for (const marked of ["|", "fi|", "{fi|}", '{"fi|"}']) {
      const result = await complete(mongo, marked, true);
      expect(JSON.parse(result.apply("find"))).toEqual({
        find: "",
        filter: {},
        limit: 100,
      });
    }
    expect(
      JSON.parse((await complete(mongo, "ag|")).apply("aggregate")),
    ).toEqual({ aggregate: "", pipeline: [{ $match: {} }, { $limit: 100 }] });
    expect((await complete(mongo, '{"fi|": "orders"}')).apply("find")).toBe(
      '{"find": "orders"}',
    );
  });

  it("quotes collection names and replaces the existing name when editing mid-string", async () => {
    for (const marked of [
      '{"find": "ord|"}',
      '{"find": "ord|ers"}',
      '{"find": |}',
    ]) {
      expect(JSON.parse((await complete(mongo, marked)).apply(weird))).toEqual({
        find: weird,
      });
    }
    expect((await complete(mongo, '{"find":"ord|')).apply("orders")).toBe(
      '{"find":"orders"',
    );
    expect(
      (await complete(mongo, '{"find":"orders","fi|"}')).apply("filter"),
    ).toBe('{"find":"orders","filter": {}}');
    expect(
      (await complete(mongo, '{"find":"orders","limit":4, "|"}')).labels,
    ).not.toContain("limit");
  });

  it("resolves only cached fields for the active collection and preserves literal data", async () => {
    expect(
      (await complete(mongo, '{"find":"x","filter":{"s|')).labels,
    ).not.toContain("status");
    expect(
      (await complete(mongo, '{"find":"orders","filter":{"sta|')).apply(
        "status",
      ),
    ).toBe('{"find":"orders","filter":{"status": ');
    expect(
      (
        await complete(
          mongo,
          '{"find":"orders","filter":{"x|": 9223372036854775807}}',
        )
      ).apply("${x}"),
    ).toBe('{"find":"orders","filter":{"${x}": 9223372036854775807}}');
    expect(
      (await complete(mongo, '{"find":"orders","filter":{"status":"pa|'))
        .labels,
    ).toEqual([]);
    expect(
      (await complete(mongo, '{"find":"orders","filter":{"status":{"$e|'))
        .labels,
    ).toContain("$eq");
    expect(
      (await complete(mongo, '{"find":"orders","filter":{"$or":[{"sta|'))
        .labels,
    ).toContain("status");
  });

  it("distinguishes pipeline stages, field references and aggregation operators", async () => {
    expect(
      (await complete(mongo, '{"aggregate":"orders","pipeline":[|]}')).apply(
        "$limit",
      ),
    ).toBe('{"aggregate":"orders","pipeline":[{"$limit": 100}]}');
    expect(
      (
        await complete(mongo, '{"aggregate":"orders","pipeline":[{"$m|"}]}')
      ).apply("$match"),
    ).toBe('{"aggregate":"orders","pipeline":[{"$match": {}}]}');
    expect(
      (
        await complete(
          mongo,
          '{"aggregate":"orders","pipeline":[{"$group":{"_id":"$st|',
        )
      ).labels,
    ).toContain("$status");
    expect(
      (
        await complete(
          mongo,
          '{"aggregate":"orders","pipeline":[{"$group":{"total":{"$s|',
        )
      ).labels,
    ).toContain("$sum");
  });
});

describe("MongoDB collection filters", () => {
  const filter = mongoFilterAssist([
    { name: "status", kind: "string" },
    { name: "total", kind: "number" },
    { name: "${x}", kind: "number" },
  ]);

  it("starts a filter at the value, preserving literal field names and JSON pairs", async () => {
    for (const marked of ["|", "sta|", '"sta|"', "{|}", '{"sta|"}']) {
      const result = await complete(filter, marked, marked === "|");
      expect(result.labels).not.toContain("find");
      expect(result.apply("status")).toBe('{"status": }');
      const { state } = result;
      expect(
        state.update(state.replaceSelection('"paid"')).state.doc.toString(),
      ).toBe('{"status": "paid"}');
    }
    expect((await complete(filter, "|", true)).apply("${x}")).toBe(
      '{"${x}": }',
    );
  });

  it("distinguishes predicates and field operators without changing existing values", async () => {
    const nested = await complete(filter, '{"$or":[{"sta|"}]}');
    expect(nested.apply("status")).toBe('{"$or":[{"status": }]}');
    const operand = await complete(
      filter,
      '{"total":{"$g|t": 9223372036854775807}}',
    );
    expect(operand.labels).not.toContain("status");
    expect(operand.apply("$gte")).toBe(
      '{"total":{"$gte": 9223372036854775807}}',
    );
    const list = await complete(filter, '{"status":{$i|}}');
    expect(list.apply("$in")).toBe('{"status":{"$in": []}}');
    expect(list.state.sliceDoc(list.state.selection.main.head)).toBe("]}}");
    expect((await complete(filter, "$o|")).apply("$or")).toBe('{"$or": [{}]}');
    expect(
      (await complete(filter, '{"status":"paid", |}')).labels,
    ).not.toContain("status");
  });

  it("stays quiet for values and complete documents", async () => {
    for (const marked of [
      "|",
      "{}|",
      '{"status":"pa|"}',
      '{"total": 4|}',
      '{"total":{"$gt": 4}} |',
    ]) {
      expect((await complete(filter, marked)).labels).toEqual([]);
    }
  });
});

describe("Redis completion", () => {
  it("distinguishes standalone and cluster support", async () => {
    const local = (await complete(redis, "|", true)).labels;
    const distributed = (await complete(cluster, "|", true)).labels;
    expect(local).toContain("SCAN");
    expect(local).not.toContain("CLUSTER");
    expect(distributed).not.toContain("SCAN");
    expect(distributed).toContain("CLUSTER");
    expect((await complete(cluster, "cluster |")).labels).toContain("KEYSLOT");
    expect((await complete(cluster, "scan 0 |")).labels).toEqual([]);
  });

  it("offers matching loaded key types and escapes Redis bytes on acceptance", async () => {
    for (const marked of [
      "hgetall inve|",
      'HGETALL "inve|"',
      "HGETALL 'inv|'",
      "HGETALL |",
    ]) {
      const result = await complete(cluster, marked);
      expect(result.labels).toEqual(["inventory:SKU-104"]);
      expect(result.apply("inventory:SKU-104")).toMatch(
        /^hgetall "inventory:SKU-104"$/i,
      );
    }
    expect((await complete(redis, "GET |")).apply(weird)).toBe(
      String.raw`GET "따 옴\"표\\키\x0a\x01"`,
    );
    expect((await complete(redis, "MGET 'a b' |")).labels).toContain(
      "session:1000",
    );
    expect((await complete(redis, "SET 'a b' |")).labels).toEqual([]);
    expect((await complete(redis, "PING\nGET |")).labels).toEqual([]);
    expect(redisKeyType("memory", ["usage"])).toBe("key");
    expect(redisKeyType("hget", ["k"])).toBeUndefined();
  });

  it("distinguishes options from values and avoids conflicting options", async () => {
    expect((await complete(redis, 'HSCAN "a b" 0 CO|')).apply("COUNT")).toBe(
      'HSCAN "a b" 0 COUNT',
    );
    expect(redisOptions("hscan", ["key", "0", "match", "COUNT"])).toEqual([
      "COUNT",
      "NOVALUES",
    ]);
    expect(redisOptions("scan", ["0", "count"])).toEqual([]);
    expect(redisOptions("zrange", ["key", "0", "-1", "BYSCORE"])).toEqual([
      "REV",
      "WITHSCORES",
      "LIMIT",
    ]);
    expect(redisOptions("SET", ["k", "EX", "NX", "EX", "10"])).toEqual(["GET"]);
    expect(redisOptions("xrevrange", ["events", "+", "-"])).toEqual(["COUNT"]);
  });
});

describe("MongoDB nested path assistance", () => {
  const columns = [
    "customer",
    "customer.city",
    "customer.address",
    "customer.address.zip",
    "items",
    "items.sku",
    "items.price",
  ].map((name) => ({ name, kind: "string" }));
  const table = mongoFilterAssist(columns);
  const consoleSource = mongoAssist({ ...catalog, cached: () => columns });
  it("keeps children out of the initial list and resolves fields relative to an $elemMatch", async () => {
    expect((await complete(table, '{"cu|')).labels).not.toContain(
      "customer.city",
    );
    const nested = await complete(table, '{"customer.c|"}');
    expect(nested.labels).toContain("customer.city");
    expect(nested.labels).not.toContain("customer.address.zip");
    expect(nested.apply("customer.city")).toBe('{"customer.city": }');
    const item = await complete(table, '{"items":{"$elemMatch":{"sk|"}}}');
    expect(item.labels).toContain("sku");
    expect(item.labels).not.toContain("items.sku");
    expect(item.apply("sku")).toBe('{"items":{"$elemMatch":{"sku": }}}');
  });
  it("supports bare dotted filters and projections without rewriting the enclosing query", async () => {
    expect((await complete(table, "items.s|")).apply("items.sku")).toBe(
      '{"items.sku": }',
    );
    const command = await complete(
      consoleSource,
      '{"find":"orders","projection":{"items.s|"}}',
    );
    expect(command.apply("items.sku")).toBe(
      '{"find":"orders","projection":{"items.sku": 1}}',
    );
    const group = await complete(
      consoleSource,
      '{"aggregate":"orders","pipeline":[{"$group":{"_id":"$customer.c|"}}]}',
    );
    expect(group.apply("$customer.city")).toContain('"_id":"$customer.city"');
  });
});

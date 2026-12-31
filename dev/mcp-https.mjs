// Spawned by the Rust loopback fixture. No token in command lines or logs.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { request } from "node:https";
import {
  Client,
  StreamableHTTPClientTransport,
} from "@modelcontextprotocol/client";

const url = new URL(process.argv[2]);
const authorization = "Bearer " + readFileSync(0, "utf8");
function probe(headers, options = {}) {
  return new Promise((resolve, reject) => {
    const req = request(url, { headers, ...options }, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("error", reject);
    req.end();
  });
}
await assert.rejects(probe({}, { ca: [] }), /self.signed/i);
assert.equal(await probe({}), 401);
assert.equal(await probe({ authorization: "Bearer wrong" }), 401);
assert.equal(await probe({ authorization, host: "127.0.0.1:1" }), 403);
assert.equal(
  await probe({ authorization, origin: "https://elsewhere.invalid" }),
  403,
);
assert.equal(await probe({ authorization, origin: url.origin }), 405);
console.log(
  "TLS trust required, missing/wrong token 401, Host/Origin 403, GET 405",
);
for (const [mode, version] of [
  ["auto", "2026-07-28"],
  ["legacy", "2025-11-25"],
]) {
  const client = new Client(
    { name: "quarry-lan", version: "1.0.0" },
    { versionNegotiation: { mode } },
  );
  try {
    await client.connect(
      new StreamableHTTPClientTransport(url, {
        requestInit: { headers: { authorization } },
      }),
    );
    assert.equal(client.getNegotiatedProtocolVersion(), version);
    const { tools } = await client.listTools();
    assert.deepEqual(
      tools.map((t) => t.name),
      ["list_databases", "list_objects", "describe", "query", "execute"],
    );
    const result = await client.callTool({
      name: "list_databases",
      arguments: { offline: true },
    });
    const catalog = JSON.parse(result.content[0].text);
    assert.deepEqual(
      catalog.connections.map((c) => c.id),
      ["demo-15432"],
    );
    const connection = "demo-15432";
    const denied = await client.callTool({
      name: "execute",
      arguments: {
        connection,
        query: "CREATE TEMP TABLE quarry_lan_test(id int)",
      },
    });
    assert.equal(denied.isError, true);
    assert.match(denied.content[0].text, /Read-only connection/);
    if (process.env.QUARRY_LAN_DEMO === "1") {
      const read = await client.callTool({
        name: "query",
        arguments: {
          connection,
          query: "SELECT count(*) AS orders_count FROM orders",
        },
      });
      assert.ok(!read.isError, read.content[0].text);
      console.log(read.content[0].text);
    }
    console.log(version, "5 tools, demo catalog OK, read-only execute denied");
  } finally {
    await client.close();
  }
}

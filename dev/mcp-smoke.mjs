// Exercise the packaged app via the official SDK, with an isolated profile store.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

const command = resolve(
  process.argv[2] ??
    (process.platform === "win32"
      ? "src-tauri/target/release/dbtool.exe"
      : "src-tauri/target/release/bundle/macos/Quarry.app/Contents/MacOS/dbtool"),
);
// Run the exact UI command with piped stdio. A ping never opens the profile store.
const probe = spawnSync(command, ["--mcp"], {
  input:
    JSON.stringify({ jsonrpc: "2.0", id: "확인", method: "ping" }) + "\r\n",
  encoding: "utf8",
  windowsHide: true,
  timeout: 30_000,
});
if (probe.error) throw probe.error;
assert.equal(probe.status, 0, probe.stderr);
assert.deepEqual(JSON.parse(probe.stdout), {
  jsonrpc: "2.0",
  id: "확인",
  result: {},
});

// Check the real installation without opening any saved profiles or UI.
const local = new Client({ name: "quarry-window-smoke", version: "1.0.0" });
try {
  await local.connect(new StdioClientTransport({ command, args: ["--mcp"] }));
  const { tools } = await local.listTools();
  assert.deepEqual(
    tools.map((t) => t.name),
    [
      "list_databases",
      "list_objects",
      "describe",
      "query",
      "execute",
      "quarry_use",
    ],
  );
  console.log("Local stdio · quarry_use available");
} finally {
  await local.close();
}

const directory = await mkdtemp(join(tmpdir(), "Quarry 테스트 "));
try {
  const profile = { id: "sdk-probe", name: "한글 경로 확인" };
  await writeFile(
    join(directory, "connections.json"),
    JSON.stringify([profile]),
  );
  for (const [mode, version] of [
    ["auto", "2026-07-28"],
    [{ pin: "2026-07-28" }, "2026-07-28"],
    ["legacy", "2025-11-25"],
  ]) {
    const client = new Client(
      { name: "quarry-smoke", version: "1.0.0" },
      { versionNegotiation: { mode } },
    );
    try {
      await client.connect(
        new StdioClientTransport({
          command,
          args: ["--mcp", "--demo-dir", directory],
        }),
      );
      assert.equal(client.getNegotiatedProtocolVersion(), version);
      if (mode === "legacy") await client.ping();
      const { tools } = await client.listTools();
      assert.deepEqual(
        tools.map((t) => t.name),
        ["list_databases", "list_objects", "describe", "query", "execute"],
      );
      const catalog = await client.callTool({
        name: "list_databases",
        arguments: { offline: true },
      });
      const { connections } = JSON.parse(catalog.content[0].text);
      assert.equal(connections.length, 1);
      assert.equal(connections[0].id, profile.id);
      assert.equal(connections[0].name, profile.name);
      const invalid = await client.callTool({
        name: "query",
        arguments: { connection: "no-such-id", query: "SELECT 1" },
      });
      assert.equal(invalid.isError, true);
      console.log("Quarry MCP OK", version, mode);
    } finally {
      await client.close();
    }
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}

// Specs in dev/*.e2e.mjs import { test, expect } from "./ui-fixture.mjs".
// The page starts with an empty profile store. Optionally call
// await bridge.invoke("add_demos") before await page.goto("/").
import { test as base } from "@playwright/test";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";

export { expect } from "@playwright/test";

// On macOS, WebKit uses Option+Tab to include buttons in keyboard navigation.
export const buttonTab = (browserName) =>
  process.platform === "darwin" && browserName === "webkit" ? "Alt+Tab" : "Tab";

function startBridge() {
  const child = spawn(
    "cargo",
    ["run", "--quiet", "--example", "ui_test_bridge"],
    {
      cwd: new URL("../src-tauri/", import.meta.url),
      env: {
        ...process.env,
        PATH: [process.env.PATH, join(homedir(), ".cargo/bin")].join(delimiter),
      },
      stdio: ["pipe", "pipe", "inherit"],
    },
  );
  const exports = [];
  const themes = [];
  const pending = new Map();
  let next = 0;
  let failure;
  function fail(error) {
    failure ??= error;
    for (const { reject } of pending.values()) reject(failure);
    pending.clear();
  }
  child.on("error", fail);
  child.stdin.on("error", fail);
  const closed = new Promise((resolve) => {
    child.once("close", (code, signal) => {
      fail(new Error("Rust test bridge exited · " + (signal || code)));
      resolve();
    });
  });
  createInterface({ input: child.stdout }).on("line", (line) => {
    try {
      const { seq, value, error } = JSON.parse(line);
      const task = pending.get(seq);
      if (!task) return;
      pending.delete(seq);
      if (error !== undefined) task.reject(error);
      else task.resolve(value);
    } catch (err) {
      fail(err);
    }
  });

  async function invoke(command, args = {}) {
    if (failure) throw failure;
    if (command === "plugin:app|set_app_theme") {
      themes.push(args.theme);
      return null;
    }
    if (command === "lan_status") return null;
    if (command === "mcp_config")
      return {
        command: "/Applications/Quarry.app/Contents/MacOS/dbtool",
        args: ["--mcp"],
      };
    if (command === "export_file") {
      const { name, format, data } = args;
      if (!["csv", "json", "sql", "txt"].includes(format))
        throw new Error("Unsupported file format");
      exports.push({ name, format, data });
      return true;
    }
    const seq = ++next;
    const line = JSON.stringify({ seq, command, args }) + "\n";
    return new Promise((resolve, reject) => {
      pending.set(seq, { resolve, reject, job: args?.job });
      child.stdin.write(line);
    });
  }

  async function close() {
    for (const { job } of [...pending.values()]) {
      if (job) void invoke("cancel", { job }).catch(() => {});
    }
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 5000);
    await closed;
    clearTimeout(timer);
  }
  return { invoke, exports, themes, close };
}

export const test = base.extend({
  readClipboard: async ({ browserName, context, page }, use) => {
    // WebKit allows user-initiated writes and rejects a clipboard-write
    // permission override. Chromium needs both permissions when overriding.
    await context.grantPermissions(
      browserName === "webkit"
        ? ["clipboard-read"]
        : ["clipboard-read", "clipboard-write"],
    );
    await use(() => page.evaluate(() => navigator.clipboard.readText()));
  },
  bridge: [
    async ({}, use) => {
      const bridge = startBridge();
      try {
        // Wait for cargo's initial build before starting the UI timeout.
        await bridge.invoke("profiles");
        await use(bridge);
      } finally {
        await bridge.close();
      }
    },
    { timeout: 240_000 },
  ],
  page: async ({ page, bridge, baseURL }, use) => {
    const origin = new URL(baseURL).origin;
    await page.exposeBinding(
      "__quarryInvoke",
      async ({ frame }, command, args) => {
        if (
          frame !== page.mainFrame() ||
          new URL(frame.url()).origin !== origin
        )
          return { error: "Not the test page" };
        try {
          return { value: await bridge.invoke(command, args) };
        } catch (err) {
          return {
            error: err?.code === "QUARRY_EDIT_CONFLICT" ? err : String(err),
          };
        }
      },
    );
    await page.addInitScript((origin) => {
      if (window !== window.top || location.origin !== origin) return;
      window.__TAURI_INTERNALS__ = {
        async invoke(command, args) {
          const response = await window.__quarryInvoke(command, args);
          // Tauri rejects commands with a string, e.g. QUARRY_CONFIRM_REQUIRED.
          if ("error" in response) throw response.error;
          return response.value;
        },
      };
    }, origin);
    await use(page);
  },
});

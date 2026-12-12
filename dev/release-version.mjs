import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import manifest from "../package.json" with { type: "json" };
import lock from "../package-lock.json" with { type: "json" };
import tauri from "../src-tauri/tauri.conf.json" with { type: "json" };

// Read Cargo's resolved workspace version without parsing TOML ourselves.
const metadata = JSON.parse(
  execFileSync("cargo", [
    "metadata",
    "--manifest-path",
    "src-tauri/Cargo.toml",
    "--format-version=1",
    "--no-deps",
    "--locked",
  ]),
);
const { version } = manifest;
assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
for (const [source, actual] of [
  ["package-lock.json", lock.version],
  ["package-lock.json root", lock.packages[""].version],
  ["tauri.conf.json", tauri.version],
  ["Cargo.toml", metadata.packages.find((p) => p.name === "dbtool")?.version],
]) {
  assert.equal(
    actual,
    version,
    `${source} must match package.json (${version})`,
  );
}
console.log(version);

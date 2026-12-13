import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL("..", import.meta.url)));
const cargoHome = process.env.CARGO_HOME || join(homedir(), ".cargo");
process.env.PATH = [join(cargoHome, "bin"), process.env.PATH].join(delimiter);

const read = (file) => readFileSync(file, "utf8");
const { version } = JSON.parse(read("package.json"));
const [next = version, ...extra] = process.argv.slice(2);
const stable = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
assert.match(version, stable);
assert.ok(
  !extra.length && stable.test(next),
  "Usage: npm run release:version -- X.Y.Z",
);

function check(file, actual) {
  assert.equal(actual, version, `${file} must match package.json (${version})`);
}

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
check(
  "Cargo.toml",
  metadata.packages.find((p) => p.name === "dbtool")?.version,
);

// Preserve formatting, line endings and all dependency records. Check the
// complete edit in memory before writing the first file.
const edits = new Map();
for (const file of [
  "package.json",
  "package-lock.json",
  "src-tauri/tauri.conf.json",
]) {
  const text = read(file);
  const json = JSON.parse(text);
  const roots =
    file === "package-lock.json" ? [json, json.packages[""]] : [json];
  for (const root of roots) {
    check(file, root.version);
    root.version = next;
  }
  let remaining = roots.length;
  const changed = text.replace(
    /("version"\s*:\s*")([^"]+)"/g,
    (line, prefix, value) =>
      value === version && remaining-- > 0 ? prefix + next + '"' : line,
  );
  assert.deepEqual(JSON.parse(changed), json, `Cannot safely update ${file}`);
  edits.set(file, changed);
}

// Cargo metadata --no-deps does not check the lockfile's root package.
for (const file of ["src-tauri/Cargo.toml", "src-tauri/Cargo.lock"]) {
  const text = read(file);
  const app = /(^name\s*=\s*"dbtool"\s+version\s*=\s*")([^"]+)"/gm;
  const matches = [...text.matchAll(app)];
  assert.equal(
    matches.length,
    1,
    `Expected a single dbtool package in ${file}`,
  );
  check(file, matches[0][2]);
  edits.set(
    file,
    text.replace(app, (_, prefix) => prefix + next + '"'),
  );
}

if (next !== version)
  for (const [file, text] of edits) writeFileSync(file, text);
console.log(next);

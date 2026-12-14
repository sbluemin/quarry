import { test } from "node:test";
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { signManifest, verifyArtifact } from "./updater-release.mjs";

test("release signs the version and platform of all three updater packages", (t) => {
  const dir = mkdtempSync(join(tmpdir(), "Quarry 서명 "));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const key = join(dir, "ci.key");
  execFileSync(
    process.execPath,
    [
      fileURLToPath(
        new URL("../node_modules/@tauri-apps/cli/tauri.js", import.meta.url),
      ),
      "signer",
      "generate",
      "--ci",
      "-w",
      key,
    ],
    { stdio: "ignore" },
  );
  const pubkey = readFileSync(key + ".pub", "utf8");
  process.env.TAURI_SIGNING_PRIVATE_KEY = readFileSync(key, "utf8").trim();
  const inputs = [
    "macos-arm64.app.tar.gz",
    "windows-arm64-setup.exe",
    "windows-x64-setup.exe",
  ].map((name) => join(dir, "Quarry-v1.10.0-" + name));
  for (const file of inputs) writeFileSync(file, "sample bytes");
  assert.throws(() => signManifest(dir, "1.11.0-beta.1", pubkey));
  const manifest = signManifest(dir, "1.10.0", pubkey);
  assert.deepEqual(Object.keys(manifest.platforms).sort(), [
    "darwin-aarch64",
    "windows-aarch64",
    "windows-x86_64",
  ]);
  const { url, signature } = manifest.platforms["windows-x86_64"];
  assert.equal(
    url,
    "https://github.com/sbluemin/quarry/releases/download/v1.10.0/Quarry-v1.10.0-windows-x64-setup.exe",
  );
  assert.throws(() => verifyArtifact(inputs[1], signature, pubkey, "1.10.0"));
  assert.throws(() => verifyArtifact(inputs[2], signature, pubkey, "1.11.0"));
  const altered = Buffer.from(signature, "base64")
    .toString()
    .replace("version:1.10.0", "version:1.20.0");
  assert.throws(() =>
    verifyArtifact(
      inputs[2],
      Buffer.from(altered).toString("base64"),
      pubkey,
      "1.20.0",
    ),
  );
  writeFileSync(inputs[2], "changed bytes");
  assert.throws(() => verifyArtifact(inputs[2], signature, pubkey, "1.10.0"));
});

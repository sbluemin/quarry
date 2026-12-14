import { strict as assert } from "node:assert";
import { spawnSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { basename, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const repo = "sbluemin/quarry";
const targets = {
  "darwin-aarch64": "macos-arm64.app.tar.gz",
  "windows-aarch64": "windows-arm64-setup.exe",
  "windows-x86_64": "windows-x64-setup.exe",
};
const cli = fileURLToPath(
  new URL("../node_modules/@tauri-apps/cli/tauri.js", import.meta.url),
);
const decode = (s) =>
  Buffer.from(s, "base64").toString("utf8").trimEnd().split(/\r?\n/);

// Verify both parts of the CLI's prehashed minisign output before publishing.
// This also catches a secret that belongs to a different release public key.
export function verifyArtifact(file, signature, pubkey, version) {
  const pub = Buffer.from(decode(pubkey)[1], "base64");
  const [, sig, comment, global] = decode(signature);
  const packet = Buffer.from(sig, "base64");
  assert.equal(pub.length, 42);
  assert.equal(packet.length, 74);
  assert.equal(packet.toString("ascii", 0, 2), "ED");
  assert.ok(
    packet.subarray(2, 10).equals(pub.subarray(2, 10)),
    "Updater key mismatch",
  );
  const key = createPublicKey({
    key: {
      kty: "OKP",
      crv: "Ed25519",
      x: pub.subarray(10).toString("base64url"),
    },
    format: "jwk",
  });
  const signed = packet.subarray(10);
  const hash = createHash("blake2b512").update(readFileSync(file)).digest();
  assert.ok(verify(null, hash, key, signed), "Invalid package signature");
  const prefix = "trusted comment: ";
  assert.ok(comment.startsWith(prefix));
  const binding = comment.slice(prefix.length);
  assert.ok(
    verify(
      null,
      Buffer.concat([signed, Buffer.from(binding)]),
      key,
      Buffer.from(global, "base64"),
    ),
    "Invalid metadata signature",
  );
  assert.deepEqual(binding.split("\t").slice(1), [
    "file:" + basename(file),
    "version:" + version,
  ]);
}

export function signManifest(dir, version, pubkey) {
  assert.match(version, /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
  const platforms = {};
  for (const [target, suffix] of Object.entries(targets)) {
    const name = "Quarry-v" + version + "-" + suffix;
    const path = join(dir, name);
    const result = spawnSync(
      process.execPath,
      [cli, "signer", "sign", "--app-version", version, path],
      {
        stdio: "ignore",
        timeout: 60000,
        windowsHide: true,
        env: {
          ...process.env,
          TAURI_SIGNING_PRIVATE_KEY_PASSWORD:
            process.env.TAURI_SIGNING_PRIVATE_KEY_PASSWORD ?? "",
        },
      },
    );
    if (result.status !== 0)
      throw new Error(
        "Could not sign " + name + ". Check the updater signing secret.",
      );
    const signature = readFileSync(path + ".sig", "utf8").trim();
    rmSync(path + ".sig");
    verifyArtifact(path, signature, pubkey, version);
    platforms[target] = {
      signature,
      url:
        "https://github.com/" +
        repo +
        "/releases/download/v" +
        version +
        "/" +
        name,
    };
  }
  const manifest = { version, pub_date: new Date().toISOString(), platforms };
  writeFileSync(
    join(dir, "latest.json"),
    JSON.stringify(manifest, null, 2) + "\n",
  );
  return manifest;
}
if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const { version, plugins } = JSON.parse(
    readFileSync(new URL("../src-tauri/tauri.conf.json", import.meta.url)),
  );
  assert.equal(process.env.TAG, "v" + version);
  assert.equal(process.env.GITHUB_REPOSITORY ?? repo, repo);
  assert.equal(plugins.updater.requireSignedVersion, true);
  assert.ok(
    process.env.TAURI_SIGNING_PRIVATE_KEY ||
      process.env.TAURI_SIGNING_PRIVATE_KEY_PATH,
    "Missing updater signing key",
  );
  signManifest(process.cwd(), version, plugins.updater.pubkey);
}

import { execFile } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { loadLocalVaultKeyring } from "../src/server/local/vault-keyring.mjs";
import { clearVaultKeyring, decryptCredential, encryptCredential } from "../src/server/vault";

const identity = { credentialId: "credential", ownerId: "owner", provider: "openai" };

it("authenticates all identity fields, IV, ciphertext, tag and key version", () => {
  const key = randomBytes(32);
  const ring = { activeVersion: "v1", keys: new Map([["v1", key], ["v2", key]]) };
  const plaintext = Buffer.from("test-only credential");
  const encrypted = encryptCredential(plaintext, identity, ring);
  expect(encrypted.iv).toHaveLength(12);
  expect(encrypted.authTag).toHaveLength(16);
  expect(encryptCredential(plaintext, identity, ring).iv).not.toEqual(encrypted.iv);
  const opened = decryptCredential(encrypted, identity, ring);
  expect(opened).toEqual(plaintext);
  opened.fill(0);

  for (const field of ["credentialId", "ownerId", "provider"] as const) {
    expect(() => decryptCredential(encrypted, { ...identity, [field]: "other" }, ring)).toThrow("VAULT_AUTH_FAILED");
  }
  for (const field of ["iv", "ciphertext", "authTag"] as const) {
    const modified = Buffer.from(encrypted[field]);
    modified[0] ^= 1;
    expect(() => decryptCredential({ ...encrypted, [field]: modified }, identity, ring)).toThrow("VAULT_AUTH_FAILED");
  }
  expect(() => decryptCredential({ ...encrypted, keyVersion: "v2" }, identity, ring)).toThrow("VAULT_AUTH_FAILED");
  expect(() => decryptCredential(encrypted, identity, { ...ring, keys: new Map([["v1", randomBytes(32)]]) })).toThrow("VAULT_AUTH_FAILED");
  expect(() => decryptCredential(encrypted, identity, { ...ring, keys: new Map() })).toThrow("VAULT_KEY_UNAVAILABLE");
});

it("loads old and active versions from configured keys and fails closed on invalid settings", () => {
  const json = JSON.stringify({ v1: randomBytes(32).toString("base64"), v2: randomBytes(32).toString("base64") });
  const old = loadLocalVaultKeyring({}, { MINDFLOW_KEYRING_JSON: json });
  const active = loadLocalVaultKeyring({}, { MINDFLOW_KEYRING_JSON: json, MINDFLOW_ACTIVE_KEY_VERSION: "v2" });
  const input = Buffer.from("test-only");
  const existing = encryptCredential(input, identity, old);
  expect(encryptCredential(input, identity, active).keyVersion).toBe("v2");
  expect(decryptCredential(existing, identity, active)).toEqual(input);
  clearVaultKeyring(old);
  clearVaultKeyring(active);
  expect(old.keys.get("v1")).toEqual(Buffer.alloc(32));
  expect(() => loadLocalVaultKeyring({}, { MINDFLOW_KEYRING_JSON: json, MINDFLOW_ACTIVE_KEY_VERSION: "v3" })).toThrow("VAULT_KEY_UNAVAILABLE");
  expect(() => loadLocalVaultKeyring({}, { MINDFLOW_KEYRING_JSON: "test-only invalid JSON" })).toThrow(/^VAULT_KEY_UNAVAILABLE$/);
});

it("shares a private key across concurrent initializers and restarts", async () => {
  const root = mkdtempSync(join(tmpdir(), "mindflow-vault-"));
  const env = { MINDFLOW_DATA_DIR: root };
  const path = join(root, "vault-master.key");
  try {
    expect(() => loadLocalVaultKeyring({}, env)).toThrow("VAULT_KEY_UNAVAILABLE");
    const keyringModule = new URL("../src/server/local/vault-keyring.mjs", import.meta.url).href;
    const script = `import { createHash } from 'node:crypto';
      import { loadLocalVaultKeyring } from ${JSON.stringify(keyringModule)};
      const ring = loadLocalVaultKeyring({createIfMissing: true}, ${JSON.stringify(env)});
      process.stdout.write(createHash('sha256').update(ring.keys.get('v1')).digest('hex'));`;
    const runs = await Promise.all([0, 1].map(() => promisify(execFile)(
      process.execPath, ["--input-type=module", "-e", script],
    )));
    const keyring = loadLocalVaultKeyring({}, env);
    const digest = createHash("sha256").update(keyring.keys.get("v1")!).digest("hex");
    expect(runs.map(({ stdout }) => stdout)).toEqual([digest, digest]);
    if (process.platform !== "win32") {
      expect(statSync(path).mode & 0o777).toBe(0o600);
      chmodSync(path, 0o644);
      expect(() => loadLocalVaultKeyring({}, env)).toThrow("VAULT_KEY_UNAVAILABLE");
      chmodSync(path, 0o600);
    }
    clearVaultKeyring(keyring);
    writeFileSync(path, Buffer.alloc(31));
    expect(() => loadLocalVaultKeyring({ createIfMissing: true }, env)).toThrow("VAULT_KEY_UNAVAILABLE");
    writeFileSync(path, Buffer.alloc(32, 7));
    const mounted = loadLocalVaultKeyring({}, { ...env, MINDFLOW_MASTER_KEY_FILE: path, MINDFLOW_ACTIVE_KEY_VERSION: "mount" });
    expect(mounted.keys.get("mount")).toEqual(Buffer.alloc(32, 7));
    clearVaultKeyring(mounted);
    expect(() => loadLocalVaultKeyring({ createIfMissing: true }, { ...env, MINDFLOW_MASTER_KEY_FILE: path + ".missing" })).toThrow("VAULT_KEY_UNAVAILABLE");
    expect(() => loadLocalVaultKeyring({ createIfMissing: true }, { ...env, APP_MODE: "multiuser" })).toThrow("VAULT_KEY_UNAVAILABLE");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { LocalCredentialRepository } from "../src/server/local/credentials";
import { openLocalDatabase } from "../src/server/local/database.mjs";

let root: string;
let env: Record<string, string>;
let database: ReturnType<typeof openLocalDatabase>;
let store: LocalCredentialRepository;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "mindflow-credentials-"));
  env = { MINDFLOW_DATA_DIR: root };
  database = openLocalDatabase(env);
  store = new LocalCredentialRepository(database, env);
});

afterEach(() => {
  database.close();
  rmSync(root, { recursive: true, force: true });
});

const fixture = { label: "Personal", provider: "openai" as const, secret: Buffer.from("fixture-token-1234") };

it("stores encrypted bytes, exposes metadata only, and clears plaintext after use on reopen", async () => {
  const credential = await store.add(fixture);
  expect(credential).toEqual({
    id: expect.any(String), createdAt: expect.any(String), label: "Personal", provider: "openai",
    maskedSuffix: "1234", lastTestAt: null, testStatus: "untested",
  });
  const row = database.prepare("SELECT ciphertext, iv, auth_tag FROM provider_credentials").get();
  expect(row).toMatchObject({ ciphertext: expect.any(Uint8Array), iv: expect.any(Uint8Array), auth_tag: expect.any(Uint8Array) });
  expect(readFileSync(join(root, "mindflow.sqlite")).includes(fixture.secret)).toBe(false);
  const reopened = openLocalDatabase(env);
  try {
    const credentials = new LocalCredentialRepository(reopened, env);
    expect(await credentials.list()).toEqual([credential]);
    let captured: Uint8Array | undefined;
    await credentials.withPlaintext(credential.id, async (secret, info) => {
      expect(secret).toEqual(fixture.secret);
      expect(info).toEqual({ provider: "openai", generation: 1 });
      captured = secret;
    });
    expect(captured).toEqual(Buffer.alloc(fixture.secret.length));
  } finally {
    reopened.close();
  }
});

it("changes generation, resets test data, and disables reads after removal", async () => {
  const { id } = await store.add(fixture);
  expect(await store.recordTest(id, 1, "passed")).toMatchObject({ testStatus: "passed", lastTestAt: expect.any(String) });
  const replacement = Buffer.from("fixture-token-5678");
  expect(await store.replace(id, replacement)).toMatchObject({
    id, maskedSuffix: "5678", testStatus: "untested", lastTestAt: null,
  });
  expect(await store.recordTest(id, 1, "failed")).toBeNull();
  await store.withPlaintext(id, async (secret, info) => {
    expect(secret).toEqual(replacement);
    expect(info.generation).toBe(2);
  });
  expect(await store.recordTest(id, 2, "failed")).toMatchObject({ testStatus: "failed", lastTestAt: expect.any(String) });
  expect(await store.remove(id)).toBe(true);
  expect(await store.remove(id)).toBe(false);
  expect(await store.recordTest(id, 2, "passed")).toBeNull();
  const use = vi.fn();
  expect(await store.withPlaintext(id, use)).toBeNull();
  expect(use).not.toHaveBeenCalled();
  expect(await store.list()).toEqual([]);
});

it("fails closed when the master key is lost and never creates a replacement for existing credentials", async () => {
  const { id } = await store.add(fixture);
  const path = join(root, "vault-master.key");
  rmSync(path);
  await expect(store.add(fixture)).rejects.toThrow(/^VAULT_KEY_UNAVAILABLE$/);
  await expect(store.replace(id, fixture.secret)).rejects.toThrow(/^VAULT_KEY_UNAVAILABLE$/);
  const use = vi.fn();
  await expect(store.withPlaintext(id, use)).rejects.toThrow(/^VAULT_KEY_UNAVAILABLE$/);
  expect(use).not.toHaveBeenCalled();
  expect(existsSync(path)).toBe(false);
  expect(await store.list()).toHaveLength(1);
});

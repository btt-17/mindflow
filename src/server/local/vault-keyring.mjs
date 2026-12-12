import { randomBytes, randomUUID } from "node:crypto";
import { closeSync, constants, fstatSync, fsyncSync, linkSync, lstatSync, openSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { readConfig } from "../../lib/config.mjs";
import { hasPrivatePermissions, preparePrivateDirectory } from "./private-path.mjs";

const version = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,63}$/);
const encodedKey = z.string().regex(/^[A-Za-z0-9+/]{43}=$/);

/** @param {string} path @param {boolean} native */
function readKeyFile(path, native) {
  if (native && lstatSync(path, { throwIfNoEntry: false })?.isSymbolicLink()) throw new Error();
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | (native ? constants.O_NOFOLLOW : 0));
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.size !== 32 || (native && !hasPrivatePermissions(stat))) throw new Error();
    const key = readFileSync(fd);
    if (key.byteLength === 32) return key;
    key.fill(0);
    throw new Error();
  } finally {
    closeSync(fd);
  }
}

/** @param {string} path */
function initializeKeyFile(path) {
  const staged = `${path}.${randomUUID()}.key`;
  const key = randomBytes(32);
  let created = false;
  try {
    const fd = openSync(staged, "wx", 0o600);
    created = true;
    try {
      writeFileSync(fd, key);
      fsyncSync(fd);
    } finally {
      closeSync(fd);
    }
    try {
      // A concurrent initializer can win without replacing a fully written key.
      linkSync(staged, path);
    } catch (error) {
      if (error?.code !== "EEXIST") throw error;
    }
  } finally {
    key.fill(0);
    if (created) unlinkSync(staged);
  }
}

/**
 * @param {{createIfMissing?: boolean}} options
 * @param {Record<string, string | undefined>} env
 * @returns {import("../vault").VaultKeyring}
 */
export function loadLocalVaultKeyring({ createIfMissing = false } = {}, env = process.env) {
  const keys = new Map();
  try {
    const { dataDirectory } = readConfig(env);
    const activeVersion = version.parse(env.MINDFLOW_ACTIVE_KEY_VERSION ?? "v1");
    const { MINDFLOW_KEYRING_JSON: json, MINDFLOW_MASTER_KEY_FILE: mountedFile } = env;
    if (json && mountedFile) throw new Error();

    if (json) {
      const entries = z.record(version, encodedKey).parse(JSON.parse(json));
      for (const [keyVersion, encoded] of Object.entries(entries)) {
        const key = Buffer.from(encoded, "base64");
        keys.set(keyVersion, key);
        if (key.byteLength !== 32 || key.toString("base64") !== encoded) throw new Error();
      }
    } else if (mountedFile) {
      keys.set(activeVersion, readKeyFile(mountedFile, false));
    } else {
      if (activeVersion !== "v1") throw new Error();
      const path = join(dataDirectory, "vault-master.key");
      preparePrivateDirectory(dataDirectory, createIfMissing);
      try {
        keys.set(activeVersion, readKeyFile(path, true));
      } catch (error) {
        if (!createIfMissing || error?.code !== "ENOENT") throw error;
        initializeKeyFile(path);
        keys.set(activeVersion, readKeyFile(path, true));
      }
    }

    if (!keys.has(activeVersion)) throw new Error();
    return { activeVersion, keys };
  } catch {
    for (const key of keys.values()) key.fill(0);
    throw new Error("VAULT_KEY_UNAVAILABLE");
  }
}

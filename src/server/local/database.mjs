import { closeSync, constants, fstatSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readConfig } from "../../lib/config.mjs";
import { migrate } from "./migrations.mjs";

/** @param {import("node:fs").Stats} stat */
function hasPrivatePermissions(stat) {
  return process.platform === "win32" || (stat.uid === process.getuid?.() && (stat.mode & 0o077) === 0);
}

/** @param {Record<string, string | undefined>} env */
export function openLocalDatabase(env = process.env) {
  const { dataDirectory } = readConfig(env);
  mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  const directory = lstatSync(dataDirectory);
  if (!directory.isDirectory() || !hasPrivatePermissions(directory)) {
    throw new Error("MINDFLOW_DATA_DIR must be a private directory owned by the server user.");
  }

  const file = join(dataDirectory, "mindflow.sqlite");
  if (lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error("The local database cannot be a symbolic link.");
  }
  const flags = constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const fd = openSync(file, flags, 0o600);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || !hasPrivatePermissions(stat)) {
      throw new Error("The local database must be a private regular file owned by the server user.");
    }
  } finally {
    closeSync(fd);
  }

  const database = new DatabaseSync(file, { enableForeignKeyConstraints: true, allowExtension: false });
  try {
    database.exec("PRAGMA busy_timeout = 5000");
    migrate(database);
    readLocalOwner(database);
    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

/** @param {import("node:sqlite").DatabaseSync} database */
export function readLocalOwner(database) {
  const id = database.prepare("SELECT owner_id FROM installation WHERE slot = 1").get()?.owner_id;
  if (typeof id !== "string") throw new Error("Missing local installation owner.");
  return id;
}

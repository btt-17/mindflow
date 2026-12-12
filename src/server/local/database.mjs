import { closeSync, constants, fstatSync, lstatSync, openSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { readConfig } from "../../lib/config.mjs";
import { migrate } from "./migrations.mjs";
import { hasPrivatePermissions, preparePrivateDirectory } from "./private-path.mjs";

/** @param {Record<string, string | undefined>} env */
export function openLocalDatabase(env = process.env) {
  const { dataDirectory } = readConfig(env);
  preparePrivateDirectory(dataDirectory);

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

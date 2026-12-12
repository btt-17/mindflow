import { lstatSync, mkdirSync } from "node:fs";

/** @param {import("node:fs").Stats} stat */
export function hasPrivatePermissions(stat) {
  return process.platform === "win32" || (stat.uid === process.getuid?.() && (stat.mode & 0o077) === 0);
}

/** @param {string} dataDirectory */
export function preparePrivateDirectory(dataDirectory, create = true) {
  if (create) mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
  const directory = lstatSync(dataDirectory);
  if (!directory.isDirectory() || !hasPrivatePermissions(directory)) {
    throw new Error("MINDFLOW_DATA_DIR must be a private directory owned by the server user.");
  }
}

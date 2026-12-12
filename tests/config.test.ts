import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { readConfig } from "../src/lib/config.mjs";

describe("application configuration", () => {
  it("defaults to a local loopback listener", () => {
    expect(readConfig({})).toEqual({
      mode: "local", hostname: "127.0.0.1", port: 3000, origin: "http://127.0.0.1:3000",
      dataDirectory: resolve("data"),
    });
  });

  it("accepts an explicit matching local origin and port", () => {
    expect(readConfig({ APP_MODE: "local", APP_ORIGIN: "http://localhost:3100", PORT: "3100" }).port).toBe(3100);
  });

  it.each(["", "hosted", "LOCAL"])("rejects unknown mode %j", (APP_MODE) => {
    expect(() => readConfig({ APP_MODE })).toThrow("APP_MODE");
  });

  it("fails closed while the multi-user adapter is unavailable", () => {
    expect(() => readConfig({ APP_MODE: "multiuser" })).toThrow("Multi-user mode is not available");
  });

  it.each(["https://localhost:3000", "http://0.0.0.0:3000", "http://localhost:3100", "http://localhost:3000/path"])(
    "rejects a nonmatching local origin %j",
    (APP_ORIGIN) => expect(() => readConfig({ APP_ORIGIN })).toThrow("APP_ORIGIN"),
  );

  it("resolves a custom data directory and rejects an empty one", () => {
    expect(readConfig({ MINDFLOW_DATA_DIR: "./private" }).dataDirectory).toBe(resolve("private"));
    expect(() => readConfig({ MINDFLOW_DATA_DIR: "" })).toThrow("MINDFLOW_DATA_DIR");
  });

  it("rejects invalid port", () => {
    expect(() => readConfig({ PORT: "0" })).toThrow("PORT");
  });
});

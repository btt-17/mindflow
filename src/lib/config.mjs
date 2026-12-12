import { z } from "zod";

const modeSchema = z.enum(["local", "multiuser"]);
const portSchema = z.coerce.number().int().min(1).max(65535);

/** @param {Record<string, string | undefined>} env */
export function readConfig(env = process.env) {
  const mode = modeSchema.safeParse(env.APP_MODE ?? "local");
  if (!mode.success) throw new Error("APP_MODE must be local or multiuser.");
  if (mode.data === "multiuser") throw new Error("Multi-user mode is not available in this build.");

  const port = portSchema.safeParse(env.PORT ?? "3000");
  if (!port.success) throw new Error("PORT must be an integer from 1 to 65535.");

  const origin = URL.parse(env.APP_ORIGIN ?? `http://127.0.0.1:${port.data}`);
  if (
    !origin ||
    origin.protocol !== "http:" ||
    !["127.0.0.1", "localhost"].includes(origin.hostname) ||
    origin.username ||
    origin.password ||
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    Number(origin.port || "80") !== port.data
  ) {
    throw new Error("APP_ORIGIN must be an HTTP loopback origin matching PORT.");
  }

  return { mode: mode.data, hostname: "127.0.0.1", port: port.data, origin: origin.origin };
}

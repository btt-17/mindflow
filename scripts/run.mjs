import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import nextEnv from "@next/env";
import { readConfig } from "../src/lib/config.mjs";

const command = process.argv[2];
if (!["dev", "start", "build"].includes(command) || process.argv.length !== 3) {
  console.error("Run npm run dev, npm run build, or npm start. Configure the port with PORT.");
  process.exit(1);
}

const [major, minor] = process.versions.node.split(".").map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error("Mindflow requires Node.js 22.13 or later.");
  process.exit(1);
}

process.env.NEXT_TELEMETRY_DISABLED = "1";
nextEnv.loadEnvConfig(process.cwd(), command === "dev");

let args = [command];
if (command !== "build") {
  try {
    const config = readConfig();
    const { openLocalDatabase } = await import("../src/server/local/database.mjs");
    openLocalDatabase().close();
    args = [command, "--hostname", config.hostname, "--port", String(config.port)];
  } catch (error) {
    console.error(error.message);
    process.exit(1);
  }
}

const require = createRequire(import.meta.url);
const child = spawn(process.execPath, [require.resolve("next/dist/bin/next"), ...args], {
  stdio: "inherit",
});
child.on("exit", (code) => { process.exitCode = code ?? 1; });
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}

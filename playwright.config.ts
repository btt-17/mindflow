import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  use: { baseURL: "http://127.0.0.1:3100" },
  webServer: {
    command: "npm run dev",
    env: {
      APP_MODE: "local",
      APP_ORIGIN: "http://127.0.0.1:3100",
      MINDFLOW_DATA_DIR: "./test-results/local-db",
      PORT: "3100",
    },
    url: "http://127.0.0.1:3100",
    timeout: 120_000,
  },
  projects: [
    { name: "Desktop Chrome", use: { ...devices["Desktop Chrome"] } },
    { name: "Mobile Chrome", use: { ...devices["Pixel 7"] } },
  ],
});

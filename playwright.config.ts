import { defineConfig, devices } from "@playwright/test";

const url = process.env.BASE_URL ?? "http://localhost:8787";

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  workers: 1,
  use: { baseURL: url, trace: "retain-on-failure", ...devices["Desktop Chrome"], viewport: { width: 1360, height: 860 }, channel: process.env.CHANNEL },
  webServer: process.env.BASE_URL ? undefined : { command: "npm start", url: `${url}/api/health`, reuseExistingServer: true, timeout: 90_000 },
});

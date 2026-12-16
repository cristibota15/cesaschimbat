import { defineConfig, devices } from "@playwright/test";

/**
 * Browser tests against a running API with imported data (the development
 * database, see README). The web app is built and started by Playwright.
 */
const port = 3100;

export default defineConfig({
  testDir: "e2e",
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${port}`, ...devices["Desktop Chrome"] },
  webServer: {
    command: `pnpm exec next start --port ${port}`,
    url: `http://localhost:${port}/robots.txt`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: { API_URL: process.env["API_URL"] ?? "http://localhost:4000", NEXT_PUBLIC_SITE_URL: `http://localhost:${port}` },
  },
});

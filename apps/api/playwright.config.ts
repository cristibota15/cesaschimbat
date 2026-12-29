import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { defineConfig } from "@playwright/test";

export const TEST_DATABASE_URL = "postgresql://lege:lege_dev_password@localhost:5433/lege_test";

function rootEnv(): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of readFileSync(resolve(__dirname, "../../.env"), "utf8").split("\n")) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (m?.[1]) out[m[1]] = (m[2] ?? "").replace(/^["']|["']$/g, "");
  }
  return out;
}

/** Variables set in the environment (CI sets its own service keys) win over the root .env file, as the spec files already do. */
const env: Record<string, string | undefined> = { ...rootEnv(), ...process.env };
const port = 4100;
/**
 * A second server set up as the product runs on Vercel: accounts and the
 * assistant off, fiscal acts only, no Redis or Meilisearch, cron routes and
 * the web token on (docs/DEPLOY.md).
 */
export const FEATURES_OFF_PORT = 4101;
export const TEST_CRON_SECRET = "test-cron-secret-0123456789abcdef";
export const TEST_WEB_TOKEN = "test-web-token-0123456789abcdef";

export const TEST_ENV = {
  NODE_ENV: "test",
  LOG_LEVEL: "warn",
  API_PORT: String(port),
  DATABASE_URL: TEST_DATABASE_URL,
  REDIS_URL: env["REDIS_URL"] ?? "redis://localhost:6379",
  MEILI_URL: env["MEILI_URL"] ?? "http://localhost:7700",
  MEILI_MASTER_KEY: env["MEILI_MASTER_KEY"] ?? "",
  // Never the development indexes.
  MEILI_INDEX_PREFIX: "test_",
  ADMIN_API_TOKEN: env["ADMIN_API_TOKEN"] ?? "",
  // Never a real model in tests.
  ANTHROPIC_API_KEY: "",
  ASSISTANT_STUB_MODEL: "1",
  // Switched off in the product for now; the tests still cover them.
  FEATURE_ACCOUNTS: "1",
  FEATURE_ASSISTANT: "1",
  // The captured fixtures are Codul muncii, outside the fiscal scope.
  CATALOG_SCOPE: "all",
  // The captured acts are from 2003 on.
  DAYS_FROM: "2000-01-01",
  SMTP_URL: "",
};

export default defineConfig({
  testDir: "test/api",
  testMatch: "**/*.spec.ts",
  globalSetup: "./test/api/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { baseURL: process.env["API_BASE_URL"] ?? `http://localhost:${port}` },
  webServer: [
    {
      command: "node dist/main.js",
      cwd: __dirname,
      url: `http://localhost:${port}/health/live`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: TEST_ENV,
    },
    {
      command: "node dist/main.js",
      cwd: __dirname,
      url: `http://localhost:${FEATURES_OFF_PORT}/health/live`,
      reuseExistingServer: false,
      timeout: 60_000,
      env: {
        ...TEST_ENV,
        API_PORT: String(FEATURES_OFF_PORT),
        FEATURE_ACCOUNTS: "0",
        FEATURE_ASSISTANT: "0",
        CATALOG_SCOPE: "fiscal",
        REDIS_URL: "",
        MEILI_URL: "",
        MEILI_MASTER_KEY: "",
        CRON_SECRET: TEST_CRON_SECRET,
        WEB_API_TOKEN: TEST_WEB_TOKEN,
        JUST_RO_USER_AGENT: "lege-update-tests/0.1",
      },
    },
  ],
});

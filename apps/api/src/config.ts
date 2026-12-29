import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  DATABASE_URL: z.string().min(1),
  /**
   * Connections each API process keeps open. Serverless (Vercel) runs many small
   * processes against a pooler: keep this low there (1–3).
   */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
  /**
   * Redis holds the worker queues. Empty (Vercel): no queues; the admin routes
   * that queue work answer 503 QUEUES_DISABLED, and scheduled work runs through
   * the cron routes instead (cron.controller.ts).
   */
  REDIS_URL: z.string().default(""),
  /** Meilisearch for /v1/search and the assistant. Empty: those answer 503 SEARCH_DISABLED. The site itself searches the codes in Postgres. */
  MEILI_URL: z.union([z.literal(""), z.url()]).default(""),
  MEILI_MASTER_KEY: z.string().default(""),
  MEILI_INDEX_PREFIX: z.string().regex(/^[a-z0-9_]*$/).default(""),
  /** Public URL of the web app; sign-in links point here. */
  WEB_URL: z.url().default("http://localhost:3000"),
  /** smtp(s)://user:pass@host:port. Empty: links are logged (and returned outside production). */
  SMTP_URL: z.string().default(""),
  MAIL_FROM: z.string().default("Lege <no-reply@localhost>"),
  /** Empty disables the assistant (503 ASSISTANT_DISABLED). */
  ANTHROPIC_API_KEY: z.string().default(""),
  /** Test-only deterministic assistant model; refused outside NODE_ENV=test. */
  ASSISTANT_STUB_MODEL: z
    .enum(["0", "1", "false", "true", ""])
    .default("")
    .transform((v) => v === "1" || v === "true"),
  /**
   * Which acts /v1/acts lists. "fiscal" (default): the fiscal codes' own
   * records and the acts that touch them (product scope since 2026-12-15).
   * "all": every stored act, for a wider product later and for the tests,
   * whose captured fixtures are Codul muncii.
   */
  CATALOG_SCOPE: z.enum(["fiscal", "all"]).default("fiscal"),
  /** User accounts, favorites and notifications. Off: their routes answer 404 (owner's decision, 2026-12-15). */
  FEATURE_ACCOUNTS: z
    .enum(["0", "1", "false", "true", ""])
    .default("")
    .transform((v) => v === "1" || v === "true"),
  /** The AI assistant. Off: its routes answer 404. */
  FEATURE_ASSISTANT: z
    .enum(["0", "1", "false", "true", ""])
    .default("")
    .transform((v) => v === "1" || v === "true"),
  // Empty disables the admin API entirely (every admin call returns 503).
  ADMIN_API_TOKEN: z.string().default(""),
  /** Shared with the web server only: its requests skip the per-IP rate limit (throttle.ts). */
  WEB_API_TOKEN: z.string().default(""),
  JUST_RO_MAX_PAGES_PER_JOB: z.coerce.number().int().min(1).max(1000).default(5),
  /**
   * Bearer secret of the cron routes (/v1/cron/*). Vercel Cron sends it as
   * "Authorization: Bearer <CRON_SECRET>". Empty: the routes answer 503.
   */
  CRON_SECRET: z.string().default(""),
  /** A cron run stops itself after this many seconds; keep it below the function's maxDuration (vercel.json: 800). */
  CRON_TIME_BUDGET_SECONDS: z.coerce.number().int().min(30).max(3600).default(720),
  /** Where to ask the web to drop its cached pages after a sync changed data (POST {WEB_URL}/revalidate). Empty: pages refresh on their own within 5 minutes. */
  REVALIDATE_SECRET: z.string().default(""),
  /** Same names and meaning as in the worker (apps/worker/src/config.ts): the cron routes run the same jobs. */
  JUST_RO_SOAP_ENDPOINT: z.url().default("https://legislatie.just.ro/apiws/FreeWebService.svc/SOAP"),
  JUST_RO_USER_AGENT: z
    .string()
    .default("")
    .refine((v) => !/mozilla|chrome|safari|gecko/i.test(v), "Must identify this client honestly, not as a browser"),
  JUST_RO_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(60_000),
  JUST_RO_MIN_INTERVAL_MS: z.coerce.number().int().min(500).default(2000),
  JUST_RO_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(3),
  CONSOLIDATED_MAX_HISTORY_PAGES: z.coerce.number().int().min(0).max(200).default(3),
  CONSOLIDATED_MIN_INTERVAL_MS: z.coerce.number().int().min(2000).default(5000),
  WATCH_MAX_PAGES_PER_QUERY: z.coerce.number().int().min(1).max(60).default(30),
  /** Reads every act of the year from legislatie.just.ro for the day-by-day history (/v1/days). Off: the cron route answers "disabled". */
  DAILY_ACTS_ENABLED: z
    .enum(["0", "1", "false", "true", ""])
    .default("")
    .transform((v) => v === "1" || v === "true"),
  /** First day of the history. Earlier days hold only the fiscal acts and would look complete when they are not. */
  DAYS_FROM: z.iso.date().default("2026-12-01"),
  MO_BASE_URL: z.url().default("https://monitoruloficial.ro"),
  MO_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),
  MO_MIN_INTERVAL_MS: z.coerce.number().int().min(1000).default(3000),
  SYNC_STALE_AFTER_HOURS: z.coerce.number().int().min(1).default(72),
});

export type ApiConfig = z.infer<typeof EnvSchema>;

export const API_CONFIG = Symbol("API_CONFIG");

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ApiConfig {
  const rootEnv = resolve(__dirname, "../../../.env");
  if (env === process.env && !env["DATABASE_URL"] && existsSync(rootEnv)) {
    process.loadEnvFile(rootEnv);
  }
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    throw new Error(`Invalid API configuration: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
  }
  if (parsed.data.ASSISTANT_STUB_MODEL && parsed.data.NODE_ENV !== "test") {
    throw new Error("ASSISTANT_STUB_MODEL is only allowed with NODE_ENV=test");
  }
  if (parsed.data.MEILI_URL && parsed.data.MEILI_MASTER_KEY.length < 16) {
    throw new Error("MEILI_MASTER_KEY must be at least 16 characters when MEILI_URL is set");
  }
  if (parsed.data.CRON_SECRET && !parsed.data.JUST_RO_USER_AGENT) {
    throw new Error("CRON_SECRET is set but JUST_RO_USER_AGENT is empty: the cron routes contact the sources and must identify this client");
  }
  for (const name of ["CRON_SECRET", "REVALIDATE_SECRET"] as const) {
    if (parsed.data.NODE_ENV === "production" && parsed.data[name] && parsed.data[name].length < 32) {
      throw new Error(`${name} must be at least 32 characters in production`);
    }
  }
  if (parsed.data.NODE_ENV === "production" && parsed.data.WEB_API_TOKEN && parsed.data.WEB_API_TOKEN.length < 32) {
    throw new Error("WEB_API_TOKEN must be at least 32 characters in production");
  }
  if (parsed.data.NODE_ENV === "production" && parsed.data.ADMIN_API_TOKEN && parsed.data.ADMIN_API_TOKEN.length < 32) {
    throw new Error("ADMIN_API_TOKEN must be at least 32 characters in production");
  }
  return parsed.data;
}

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";

const bool = z
  .enum(["true", "false", "1", "0", ""])
  .default("false")
  .transform((v) => v === "true" || v === "1");

/** A cron pattern of one minute, at most four listed hours, every day. */
export function atMostFourRunsADay(pattern: string): boolean {
  const [minute, hours, ...rest] = pattern.trim().split(/\s+/);
  return (
    /^\d{1,2}$/.test(minute ?? "") &&
    /^\d{1,2}(,\d{1,2}){0,3}$/.test(hours ?? "") &&
    rest.length === 3 &&
    rest.every((f) => f === "*")
  );
}

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal"]).default("info"),
  DATABASE_URL: z.string().min(1),
  REDIS_URL: z.string().min(1),
  JUST_RO_SOAP_ENDPOINT: z.url().default("https://legislatie.just.ro/apiws/FreeWebService.svc/SOAP"),
  JUST_RO_USER_AGENT: z
    .string()
    .min(5)
    .refine((v) => !/mozilla|chrome|safari|gecko/i.test(v), "Must identify this client honestly, not as a browser"),
  JUST_RO_TIMEOUT_MS: z.coerce.number().int().min(1000).max(300_000).default(60_000),
  JUST_RO_MIN_INTERVAL_MS: z.coerce.number().int().min(500).default(2000),
  JUST_RO_MAX_RETRIES: z.coerce.number().int().min(0).max(10).default(3),
  JUST_RO_MAX_PAGES_PER_JOB: z.coerce.number().int().min(1).max(1000).default(5),
  SYNC_SCHEDULES_ENABLED: bool,
  /** Time zone for every cron pattern below (publishing hours are Romanian time). */
  SCHEDULE_TZ: z.string().min(1).default("Europe/Bucharest"),
  /** Daily legislatie.just.ro searches for acts touching the watched fiscal acts (core/src/watch/scope.ts). */
  FISCAL_WATCH_ENABLED: bool,
  FISCAL_WATCH_CRON: z.string().min(9).default("15 6 * * *"),
  /**
   * Consolidated forms of the fiscal codes (legislatie.just.ro DetaliiDocument
   * pages, one request per code): at 6, 10, 14 and 18 (owner's decision,
   * 2026-12-15).
   */
  CONSOLIDATED_ENABLED: bool,
  CONSOLIDATED_CRON: z
    .string()
    .min(9)
    .default("0 6,10,14,18 * * *")
    .refine(atMostFourRunsADay, "At most four runs a day: one minute and up to four listed hours, e.g. 0 6,10,14,18 * * *"),
  /** Earlier consolidations one scheduled run may fetch to fill old texts. */
  CONSOLIDATED_MAX_HISTORY_PAGES: z.coerce.number().int().min(0).max(200).default(3),
  CONSOLIDATED_MIN_INTERVAL_MS: z.coerce.number().int().min(2000).default(5000),
  /** Page cap for one watch search. Measured 2026-12-15: the largest needs 20 pages (DATA_SOURCES.md). */
  WATCH_MAX_PAGES_PER_QUERY: z.coerce.number().int().min(1).max(60).default(30),
  /**
   * Read of the monitoruloficial.ro home page: four requests a day (owner's
   * decision, 2026-12-15). The page lists the 12 newest Partea I acts, so on a
   * busy day some can be missed here; the daily legislatie.just.ro watch still
   * finds them.
   */
  MO_LATEST_ENABLED: bool,
  MO_LATEST_CRON: z
    .string()
    .min(9)
    .default("5 6,10,14,18 * * *")
    .refine(atMostFourRunsADay, "At most four runs a day: one minute and up to four listed hours, e.g. 5 6,10,14,18 * * *"),
  MO_BASE_URL: z.url().default("https://monitoruloficial.ro"),
  MO_TIMEOUT_MS: z.coerce.number().int().min(1000).max(120_000).default(30_000),
  MO_MIN_INTERVAL_MS: z.coerce.number().int().min(1000).default(3000),
  /** smtp(s)://user:pass@host:port. Empty: notification emails are not sent (they stay in the app). */
  SMTP_URL: z.string().default(""),
  MAIL_FROM: z.string().default("Lege <no-reply@localhost>"),
  /** Public URL of the web app; links in notification emails point here. */
  WEB_URL: z.url().default("http://localhost:3000"),
  NOTIFY_EMAIL_CRON: z.string().min(9).default("*/15 * * * *"),
  SYNC_STALE_AFTER_HOURS: z.coerce.number().int().min(1).default(72),
  MEILI_URL: z.url().default("http://localhost:7700"),
  MEILI_MASTER_KEY: z.string().min(16),
  MEILI_INDEX_PREFIX: z.string().regex(/^[a-z0-9_]*$/).default(""),
  /** Search documents follow Postgres; database and Meilisearch only, so on by default. */
  SEARCH_SYNC_ENABLED: z
    .enum(["true", "false", "1", "0", ""])
    .default("true")
    .transform((v) => v === "true" || v === "1"),
});

export type WorkerConfig = z.infer<typeof EnvSchema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): WorkerConfig {
  const rootEnv = resolve(__dirname, "../../../.env");
  if (env === process.env && !env["DATABASE_URL"] && existsSync(rootEnv)) {
    process.loadEnvFile(rootEnv);
  }
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ");
    throw new Error(`Invalid worker configuration: ${issues}`);
  }
  return parsed.data;
}

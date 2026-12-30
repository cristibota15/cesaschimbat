import { timingSafeEqual } from "node:crypto";
import {
  classifyWatchedActs,
  codesWithoutRecord,
  createImportJob,
  DocumentPageClient,
  FISCAL_SCOPE,
  jobLog,
  JustRoSoapProvider,
  markStaleActs,
  MonitorulOficialClient,
  runMoLatestCheck,
  runSearchImport,
  syncConsolidatedForms,
  syncDailyActs,
  watchSearches,
  type Logger,
} from "@lege/core";
import type { Db, Prisma } from "@lege/db";
import {
  Controller,
  Get,
  Headers,
  Inject,
  NotFoundException,
  Param,
  Query,
  ServiceUnavailableException,
  UnauthorizedException,
} from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import { pino } from "pino";
import { API_CONFIG, type ApiConfig } from "./config.js";
import { DB } from "./infra.module.js";

/**
 * Scheduled work for deployments without the worker (Vercel). Vercel Cron calls
 * these routes with "Authorization: Bearer <CRON_SECRET>"; each route runs one
 * job of apps/worker/src/processors.ts inline and answers with its summary.
 *
 * Vercel Cron runs in UTC, while the owner's hours are Romanian time, which
 * moves between UTC+2 and UTC+3. vercel.json therefore calls each route at
 * both candidate UTC hours and the route runs only when the Bucharest clock
 * shows one of its hours, so the work happens once at 6, 10, 14 and 18 all
 * year. ?force=1 skips the hour check (manual runs).
 */
const TASKS = {
  /** Consolidated codes: Codul fiscal, Norme, CPF (owner's decision, 2026-12-15: 6, 10, 14, 18). */
  "consolidated-sync": { hours: [6, 10, 14, 18] },
  /** Monitorul Oficial home page, four reads a day. */
  "mo-latest": { hours: [6, 10, 14, 18] },
  /** Weekly (vercel.json: Mondays) legislatie.just.ro searches for the fiscal codes, a cross-check of daily-acts. */
  "watch-sync": { hours: [6] },
  /** Every act of the year from legislatie.just.ro, for the history by day. Away from the hours of the other jobs. */
  "daily-acts": { hours: [1, 9, 13, 21] },
  /** Database only: flag acts not verified recently. Any hour. */
  freshness: { hours: null },
} as const satisfies Record<string, { hours: readonly number[] | null }>;

type TaskName = keyof typeof TASKS;

const TIME_ZONE = "Europe/Bucharest";

/** Hour of day (0–23) in Romania at the given instant. */
export function bucharestHour(at: Date): number {
  const h = new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, hour: "numeric", hourCycle: "h23" }).format(at);
  return Number(h);
}

@SkipThrottle()
@Controller("v1/cron")
export class CronController {
  private readonly logger: Logger;
  private readonly secret: Buffer | null;

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {
    this.logger = pino({ level: config.LOG_LEVEL, base: { service: "api-cron" } });
    this.secret = config.CRON_SECRET ? Buffer.from(`Bearer ${config.CRON_SECRET}`) : null;
  }

  @Get(":task")
  async run(@Param("task") task: string, @Headers("authorization") authorization: string | undefined, @Query("force") force?: string) {
    if (!this.secret) throw new ServiceUnavailableException({ error: "CRON_DISABLED" });
    const sent = Buffer.from(authorization ?? "");
    if (sent.length !== this.secret.length || !timingSafeEqual(sent, this.secret)) throw new UnauthorizedException({ error: "CRON_UNAUTHORIZED" });
    if (!Object.hasOwn(TASKS, task)) throw new NotFoundException({ error: "CRON_TASK_NOT_FOUND" });
    const name = task as TaskName;

    const now = new Date();
    const hours: readonly number[] | null = TASKS[name].hours;
    const localHour = bucharestHour(now);
    if (hours && !hours.includes(localHour) && force !== "1") {
      return { task: name, ran: false, reason: "outside-hours", localHour, hours };
    }

    if (name === "daily-acts" && !this.config.DAILY_ACTS_ENABLED) return { task: name, ran: false, reason: "disabled", localHour };

    const started = Date.now();
    const result = await this.execute(name, now);
    const revalidated = name === "freshness" ? false : await this.revalidateWeb();
    this.logger.info({ task: name, ms: Date.now() - started, revalidated }, "cron task finished");
    return { task: name, ran: true, localHour, ms: Date.now() - started, revalidated, result };
  }

  private async execute(name: TaskName, now: Date): Promise<unknown> {
    const c = this.config;
    // Stop before Vercel's own limit (vercel.json maxDuration) so the job ends cleanly and records why.
    const signal = AbortSignal.timeout(c.CRON_TIME_BUDGET_SECONDS * 1000);
    switch (name) {
      case "consolidated-sync": {
        const client = new DocumentPageClient({
          userAgent: c.JUST_RO_USER_AGENT,
          timeoutMs: Math.max(c.JUST_RO_TIMEOUT_MS, 120_000),
          minIntervalMs: c.CONSOLIDATED_MIN_INTERVAL_MS,
        });
        const seeded = await this.seedCodes(signal);
        const synced = await syncConsolidatedForms({ db: this.db, client, maxHistoryPages: c.CONSOLIDATED_MAX_HISTORY_PAGES, logger: this.logger, signal });
        return { ...synced, seeded };
      }
      case "mo-latest": {
        const client = new MonitorulOficialClient({
          userAgent: c.JUST_RO_USER_AGENT,
          baseUrl: c.MO_BASE_URL.replace(/\/$/, ""),
          timeoutMs: c.MO_TIMEOUT_MS,
          minIntervalMs: c.MO_MIN_INTERVAL_MS,
        });
        return runMoLatestCheck({ db: this.db, client, logger: this.logger, triggeredBy: "cron:mo-latest", signal });
      }
      case "watch-sync":
        return this.watchSync(now, signal);
      case "daily-acts": {
        const provider = this.justRo();
        const daily = await syncDailyActs({
          db: this.db,
          provider,
          // Leave a minute to finish the pages in hand before the budget's own abort.
          deadline: new Date(now.getTime() + (c.CRON_TIME_BUDGET_SECONDS - 60) * 1000),
          signal,
          logger: this.logger,
        });
        // New acts reach /ultimele-modificari now, not at the weekly watch-sync. Also links the notices.
        const classified = await classifyWatchedActs(this.db, { logger: this.logger });
        return { ...daily, classified, noticesLinked: classified.noticesLinked };
      }
      case "freshness": {
        const olderThan = new Date(now.getTime() - c.SYNC_STALE_AFTER_HOURS * 3600_000);
        const flagged = await markStaleActs(this.db, { olderThan });
        return { flagged, olderThan };
      }
    }
  }

  /** Imports the record of each code that is not in the database yet (a new code in watch/scope.ts). */
  private async seedCodes(signal: AbortSignal): Promise<Array<{ code: string; status: string }>> {
    const missing = await codesWithoutRecord(this.db);
    if (!missing.length) return [];
    const provider = this.justRo();
    const out: Array<{ code: string; status: string }> = [];
    for (const spec of missing) {
      for (const query of spec.seeds) {
        try {
          const importJobId = await createImportJob(this.db, provider, { kind: "MANUAL", params: { query: { ...query }, maxPages: 2, seed: spec.key } as Prisma.InputJsonValue, triggeredBy: "cron:seed-codes" });
          const s = await runSearchImport({ db: this.db, provider, importJobId, query, maxPages: 2, resume: false, logger: this.logger, signal });
          out.push({ code: spec.key, status: s.status });
        } catch (err) {
          if (signal.aborted) throw err;
          out.push({ code: spec.key, status: err instanceof Error ? err.message : String(err) });
        }
      }
    }
    return out;
  }

  private justRo(): JustRoSoapProvider {
    const c = this.config;
    return new JustRoSoapProvider({
      endpoint: c.JUST_RO_SOAP_ENDPOINT,
      userAgent: c.JUST_RO_USER_AGENT,
      timeoutMs: c.JUST_RO_TIMEOUT_MS,
      minIntervalMs: c.JUST_RO_MIN_INTERVAL_MS,
      maxRetries: c.JUST_RO_MAX_RETRIES,
    });
  }

  /** The worker queues one ingest job per search; here they run one after another, then the classification. */
  private async watchSync(now: Date, signal: AbortSignal) {
    const c = this.config;
    const provider = this.justRo();
    const maxPages = c.WATCH_MAX_PAGES_PER_QUERY;
    const searches: Array<{ importJobId: string; status: string; reachedPageLimit?: boolean; error?: string }> = [];
    for (const query of watchSearches(FISCAL_SCOPE, now)) {
      const importJobId = await createImportJob(this.db, provider, {
        kind: "INCREMENTAL",
        params: { query: { ...query }, maxPages, watch: FISCAL_SCOPE } as Prisma.InputJsonValue,
        triggeredBy: `cron:watch-sync:${FISCAL_SCOPE}`,
      });
      try {
        const summary = await runSearchImport({ db: this.db, provider, importJobId, query, maxPages, resume: false, logger: this.logger, signal });
        if (summary.reachedPageLimit) {
          // The rest of the result set was not read today: say so, never imply completeness.
          await jobLog(this.db, importJobId, "WARN", "watch.page_limit", `Stopped at the ${maxPages}-page cap before the end of the results`, { query });
        }
        searches.push({ importJobId, status: summary.status, reachedPageLimit: summary.reachedPageLimit });
      } catch (err) {
        // Recorded on the ImportJob; tomorrow's run is the retry.
        searches.push({ importJobId, status: "FAILED", error: err instanceof Error ? err.message : String(err) });
        if (signal.aborted) break;
      }
    }
    const classified = await classifyWatchedActs(this.db, { logger: this.logger });
    return { scope: FISCAL_SCOPE, searches, classified };
  }

  /** Ask the web to drop its cached API answers so a sync shows at once, not within 5 minutes. */
  private async revalidateWeb(): Promise<boolean> {
    if (!this.config.REVALIDATE_SECRET) return false;
    try {
      const r = await fetch(new URL("/revalidate", this.config.WEB_URL), {
        method: "POST",
        headers: { authorization: `Bearer ${this.config.REVALIDATE_SECRET}` },
        signal: AbortSignal.timeout(10_000),
      });
      if (!r.ok) this.logger.warn({ status: r.status }, "web revalidation refused");
      return r.ok;
    } catch (err) {
      this.logger.warn({ err: err instanceof Error ? err.message : String(err) }, "web revalidation failed");
      return false;
    }
  }
}

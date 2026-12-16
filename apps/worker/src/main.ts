import { configureSearchIndexes, FISCAL_SCOPE, JUST_RO_SOURCE_CODE } from "@lege/core";
import { createPrismaClient } from "@lege/db";
import { Queue, Worker } from "bullmq";
import { Redis } from "ioredis";
import { Meilisearch } from "meilisearch";
import pino from "pino";
import { loadConfig } from "./config.js";
import { createNotificationSender } from "./mailer.js";
import { createDocumentPageClient, createMoClient, createProvider } from "./providers.js";
import { createIngestProcessor, createMaintenanceProcessor, moveToDeadLetter } from "./processors.js";
import { INGEST_DLQ, INGEST_QUEUE, MAINTENANCE_QUEUE } from "./queues.js";

async function main(): Promise<void> {
  const config = loadConfig();
  const logger = pino({ level: config.LOG_LEVEL, base: { service: "worker" } });
  const db = createPrismaClient(config.DATABASE_URL);
  const connection = new Redis(config.REDIS_URL, { maxRetriesPerRequest: null });

  const providers = new Map<string, ReturnType<typeof createProvider>>();
  const providerFor = (code: string) => {
    let p = providers.get(code);
    if (!p) {
      p = createProvider(code, config);
      providers.set(code, p);
    }
    return p;
  };
  const deps = {
    db,
    logger,
    providerFor,
    maxPagesPerJob: config.JUST_RO_MAX_PAGES_PER_JOB,
    staleAfterHours: config.SYNC_STALE_AFTER_HOURS,
    search: new Meilisearch({ host: config.MEILI_URL, apiKey: config.MEILI_MASTER_KEY }),
    searchIndexPrefix: config.MEILI_INDEX_PREFIX,
    watchMaxPages: config.WATCH_MAX_PAGES_PER_QUERY,
    moClient: createMoClient(config),
    pageClient: createDocumentPageClient(config),
    consolidatedMaxHistoryPages: config.CONSOLIDATED_MAX_HISTORY_PAGES,
    sendEmail: createNotificationSender(config),
    webUrl: config.WEB_URL,
  };

  const dlq = new Queue(INGEST_DLQ, { connection });
  const maintenanceQueue = new Queue(MAINTENANCE_QUEUE, { connection });
  const ingestQueue = new Queue(INGEST_QUEUE, { connection });

  // One ingest job at a time, and at most one job start per interval across
  // all worker processes: the source's limits are unknown.
  const ingestWorker = new Worker(INGEST_QUEUE, createIngestProcessor(deps), {
    connection,
    concurrency: 1,
    limiter: { max: 1, duration: config.JUST_RO_MIN_INTERVAL_MS },
  });
  ingestWorker.on("failed", (job, err) => {
    logger.warn({ jobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message }, "ingest job failed");
    void moveToDeadLetter({ db, dlq, logger }, job, err).catch((e: unknown) => logger.error({ err: e }, "dead-letter failed"));
  });
  ingestWorker.on("completed", (job, result) => logger.info({ jobId: job.id, result }, "ingest job completed"));
  ingestWorker.on("error", (err) => logger.error({ err }, "ingest worker error"));

  const maintenanceWorker = new Worker(
    MAINTENANCE_QUEUE,
    createMaintenanceProcessor({ ...deps, ingestQueue, providerCodes: [JUST_RO_SOURCE_CODE] }),
    { connection, concurrency: 1 },
  );
  maintenanceWorker.on("error", (err) => logger.error({ err }, "maintenance worker error"));

  if (config.SYNC_SCHEDULES_ENABLED) {
    await maintenanceQueue.upsertJobScheduler("source-health-hourly", { pattern: "0 * * * *" }, { name: "source-health" });
    await maintenanceQueue.upsertJobScheduler("freshness-daily", { pattern: "30 3 * * *" }, { name: "freshness" });
    logger.info("maintenance schedules enabled");
  } else {
    await maintenanceQueue.removeJobScheduler("source-health-hourly");
    await maintenanceQueue.removeJobScheduler("freshness-daily");
    logger.info("schedules disabled (SYNC_SCHEDULES_ENABLED=false)");
  }
  if (config.SEARCH_SYNC_ENABLED) {
    await configureSearchIndexes(deps.search, config.MEILI_INDEX_PREFIX).catch((err: unknown) => logger.error({ err }, "search index setup failed; sync will retry"));
    await maintenanceQueue.upsertJobScheduler("search-sync-minutely", { every: 60_000 }, { name: "search-sync", opts: { removeOnComplete: 100, removeOnFail: 100 } });
  } else {
    await maintenanceQueue.removeJobScheduler("search-sync-minutely");
  }

  // Watched acts (fiscal scope): a small daily set of portal searches and four
  // daily reads of the Monitorul Oficial home page, each behind its own flag.
  // Year-wide discovery stays unregistered until the operators answer (DATA_SOURCES.md).
  const tz = config.SCHEDULE_TZ;
  if (config.FISCAL_WATCH_ENABLED) {
    await maintenanceQueue.upsertJobScheduler("fiscal-watch-daily", { pattern: config.FISCAL_WATCH_CRON, tz }, { name: "watch-sync", data: { scope: FISCAL_SCOPE } });
    logger.info({ pattern: config.FISCAL_WATCH_CRON, tz }, "fiscal watch scheduled");
  } else {
    await maintenanceQueue.removeJobScheduler("fiscal-watch-daily");
  }
  if (config.CONSOLIDATED_ENABLED) {
    await maintenanceQueue.upsertJobScheduler(
      "consolidated-sync",
      { pattern: config.CONSOLIDATED_CRON, tz },
      { name: "consolidated-sync", opts: { removeOnComplete: 200, removeOnFail: 200 } },
    );
    logger.info({ pattern: config.CONSOLIDATED_CRON, tz }, "consolidated forms of the fiscal codes scheduled (at most four a day)");
  } else {
    await maintenanceQueue.removeJobScheduler("consolidated-sync");
  }

  // The scheduler was "mo-latest-hourly" before the four-a-day limit; drop it if a Redis still holds it.
  await maintenanceQueue.removeJobScheduler("mo-latest-hourly");
  if (config.MO_LATEST_ENABLED) {
    await maintenanceQueue.upsertJobScheduler("mo-latest", { pattern: config.MO_LATEST_CRON, tz }, { name: "mo-latest", opts: { removeOnComplete: 200, removeOnFail: 200 } });
    logger.info({ pattern: config.MO_LATEST_CRON, tz }, "Monitorul Oficial home page check scheduled (at most four a day)");
  } else {
    await maintenanceQueue.removeJobScheduler("mo-latest");
  }
  // Notifications are always stored in the app; this emails a summary when SMTP is set.
  if (deps.sendEmail) {
    await maintenanceQueue.upsertJobScheduler("notify-email", { pattern: config.NOTIFY_EMAIL_CRON, tz }, { name: "notify-email", opts: { removeOnComplete: 100, removeOnFail: 100 } });
    logger.info({ pattern: config.NOTIFY_EMAIL_CRON }, "notification emails scheduled");
  } else {
    await maintenanceQueue.removeJobScheduler("notify-email");
    logger.info("notification emails off: SMTP_URL is not set (notifications stay in the app)");
  }

  logger.info({ queues: [INGEST_QUEUE, MAINTENANCE_QUEUE] }, "worker started");

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger.info({ signal }, "shutting down: waiting for active jobs");
    const force = setTimeout(() => {
      logger.error("forced exit after 55s");
      process.exit(1);
    }, 55_000);
    force.unref();
    await Promise.allSettled([ingestWorker.close(), maintenanceWorker.close()]);
    await Promise.allSettled([dlq.close(), maintenanceQueue.close(), ingestQueue.close()]);
    await connection.quit().catch(() => undefined);
    await db.$disconnect();
    logger.info("shutdown complete");
    process.exit(0);
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});

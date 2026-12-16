import {
  classifyWatchedActs,
  createImportJob,
  deliverNotificationEmails,
  errorCode,
  isRetryable,
  jobLog,
  markStaleActs,
  reprocessDerivations,
  runMoLatestCheck,
  runSearchImport,
  syncConsolidatedForms,
  syncSearchIndex,
  watchSearches,
  JUST_RO_SOURCE_CODE,
  type LegislativeProvider,
  type Logger,
  type DocumentPageClient,
  type MonitorulOficialClient,
  type SendEmail,
} from "@lege/core";
import type { Db, Prisma } from "@lege/db";
import { UnrecoverableError, type Job, type Queue } from "bullmq";
import type { Meilisearch } from "meilisearch";
import { INGEST_JOB_OPTIONS, IngestJobSchema, ReprocessJobSchema, WatchSyncJobSchema, type MaintenanceJobName } from "./queues.js";

export interface ProcessorDeps {
  db: Db;
  logger: Logger;
  providerFor: (code: string) => LegislativeProvider;
  maxPagesPerJob: number;
  staleAfterHours: number;
  search?: Meilisearch;
  searchIndexPrefix?: string;
  /** Page cap for searches queued by a watch scope. */
  watchMaxPages?: number;
  /** Needed by "watch-sync", which queues ingest jobs. */
  ingestQueue?: Queue;
  moClient?: MonitorulOficialClient;
  /** Needed by "consolidated-sync". */
  pageClient?: DocumentPageClient;
  consolidatedMaxHistoryPages?: number;
  /** Needed by "notify-email"; absent when SMTP is not configured. */
  sendEmail?: SendEmail | null;
  /** Public web URL for links in emails. */
  webUrl?: string;
}

export function createIngestProcessor(deps: ProcessorDeps) {
  return async (job: Job, _token?: string, signal?: AbortSignal) => {
    const data = IngestJobSchema.parse(job.data);
    const provider = deps.providerFor(data.providerCode);
    const maxPages = Math.min(data.maxPages, data.watch ? (deps.watchMaxPages ?? deps.maxPagesPerJob) : deps.maxPagesPerJob);
    await deps.db.importJob.update({ where: { id: data.importJobId }, data: { queueJobId: job.id ?? null } });
    try {
      const summary = await runSearchImport({
        db: deps.db,
        provider,
        importJobId: data.importJobId,
        query: data.query,
        maxPages,
        // Retries continue where the failed attempt stopped.
        resume: data.resume === true || job.attemptsMade > 0,
        logger: deps.logger,
        ...(signal ? { signal } : {}),
      });
      if (data.watch) {
        if (summary.reachedPageLimit) {
          // The rest of the result set was not read today: say so, never imply completeness.
          await jobLog(deps.db, data.importJobId, "WARN", "watch.page_limit", `Stopped at the ${maxPages}-page cap before the end of the results`, { query: data.query });
        }
        // Database only: read the acts this search touched against the watched acts.
        await classifyWatchedActs(deps.db, { logger: deps.logger });
      }
      return summary;
    } catch (err) {
      if (!isRetryable(err)) {
        // Do not burn retries on 403s, faults or format changes.
        throw new UnrecoverableError(`${errorCode(err)}: ${err instanceof Error ? err.message : String(err)}`);
      }
      throw err;
    }
  };
}

/** Moves jobs that exhausted their retries to the dead-letter queue, with context. */
export async function moveToDeadLetter(deps: { db: Db; dlq: Queue; logger: Logger }, job: Job | undefined, err: Error): Promise<void> {
  if (!job) return;
  const maxAttempts = job.opts.attempts ?? 1;
  const exhausted = job.attemptsMade >= maxAttempts || err instanceof UnrecoverableError || err.name === "UnrecoverableError";
  if (!exhausted) return;
  await deps.dlq.add("dead", {
    originalQueue: job.queueName,
    originalJobId: job.id,
    name: job.name,
    data: job.data,
    attemptsMade: job.attemptsMade,
    failedReason: err.message,
    failedAt: new Date().toISOString(),
  });
  const importJobId = (job.data as { importJobId?: string }).importJobId ?? null;
  if (importJobId) {
    await jobLog(deps.db, importJobId, "ERROR", "job.dead_lettered", `Moved to dead-letter queue after ${job.attemptsMade} attempt(s)`, {
      reason: err.message,
    });
  }
  deps.logger.error({ jobId: job.id, importJobId, reason: err.message }, "job dead-lettered");
}

export function createMaintenanceProcessor(deps: ProcessorDeps & { providerCodes: string[] }) {
  return async (job: Job, _token?: string, signal?: AbortSignal) => {
    const name = job.name as MaintenanceJobName;
    if (name === "source-health") {
      const results: Record<string, string> = {};
      for (const code of deps.providerCodes) {
        const provider = deps.providerFor(code);
        const r = await provider.checkAvailability();
        await deps.db.legislativeSource.updateMany({
          where: { code },
          data: { availability: r.status, availabilityDetail: r.detail.slice(0, 1000), availabilityCheckedAt: r.checkedAt },
        });
        results[code] = r.status;
      }
      deps.logger.info({ results }, "source health checked");
      return results;
    }
    if (name === "freshness") {
      const olderThan = new Date(Date.now() - deps.staleAfterHours * 3600_000);
      const flagged = await markStaleActs(deps.db, { olderThan });
      deps.logger.info({ flagged, olderThan }, "freshness check");
      return { flagged };
    }
    if (name === "search-sync") {
      if (!deps.search) throw new UnrecoverableError("search-sync needs a Meilisearch client");
      const r = await syncSearchIndex(deps.db, deps.search, { prefix: deps.searchIndexPrefix ?? "" });
      if (r.indexed) deps.logger.info({ ...r }, "search index synced");
      return r;
    }
    if (name === "reprocess") {
      const data = ReprocessJobSchema.parse(job.data);
      return reprocessDerivations({
        db: deps.db,
        logger: deps.logger,
        importJobId: data.importJobId,
        sourceId: data.sourceId,
        ...(data.legalActIds ? { legalActIds: data.legalActIds } : {}),
        ...(data.limit ? { limit: data.limit } : {}),
        ...(data.dryRun ? { dryRun: true } : {}),
      });
    }
    if (name === "watch-sync") {
      const { scope } = WatchSyncJobSchema.parse(job.data ?? {});
      if (!deps.ingestQueue) throw new UnrecoverableError("watch-sync needs the ingest queue");
      const provider = deps.providerFor(JUST_RO_SOURCE_CODE);
      const maxPages = deps.watchMaxPages ?? deps.maxPagesPerJob;
      const queued: string[] = [];
      for (const query of watchSearches(scope, new Date())) {
        const importJobId = await createImportJob(deps.db, provider, { kind: "INCREMENTAL", params: { query: { ...query }, maxPages, watch: scope } as Prisma.InputJsonValue, triggeredBy: `schedule:watch-sync:${scope}` });
        await deps.ingestQueue.add("search-import", { importJobId, providerCode: JUST_RO_SOURCE_CODE, query, maxPages, watch: scope }, { ...INGEST_JOB_OPTIONS, jobId: importJobId });
        queued.push(importJobId);
      }
      deps.logger.info({ scope, queued: queued.length }, "watch searches queued");
      return { scope, queued };
    }
    if (name === "watch-classify") {
      return classifyWatchedActs(deps.db, { logger: deps.logger });
    }
    if (name === "mo-latest") {
      if (!deps.moClient) throw new UnrecoverableError("mo-latest needs a Monitorul Oficial client");
      try {
        return await runMoLatestCheck({ db: deps.db, client: deps.moClient, logger: deps.logger, triggeredBy: "schedule:mo-latest" });
      } catch (err) {
        // Recorded on its ImportJob; the next hourly run is the retry.
        throw new UnrecoverableError(`${errorCode(err)}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (name === "consolidated-sync") {
      if (!deps.pageClient) throw new UnrecoverableError("consolidated-sync needs a document page client");
      const r = await syncConsolidatedForms({
        db: deps.db,
        client: deps.pageClient,
        maxHistoryPages: deps.consolidatedMaxHistoryPages ?? 3,
        logger: deps.logger,
        ...(signal ? { signal } : {}),
      });
      deps.logger.info({ codes: r.codes }, "consolidated forms checked");
      return r;
    }
    if (name === "notify-email") {
      if (!deps.sendEmail || !deps.webUrl) throw new UnrecoverableError("notify-email needs SMTP_URL and WEB_URL");
      const r = await deliverNotificationEmails(deps.db, deps.sendEmail, { webUrl: deps.webUrl, logger: deps.logger });
      if (r.users) deps.logger.info({ ...r }, "notification emails sent");
      return r;
    }
    throw new UnrecoverableError(`Unknown maintenance job "${job.name}"`);
  };
}

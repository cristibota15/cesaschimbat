import type { Db, ImportJobKind, LegislativeSource, LogLevel, Prisma } from "@lege/db";
import { fingerprint } from "../hash.js";
import { errorCode, SourceError } from "../http/errors.js";
import { silentLogger, type Logger } from "../logger.js";
import type { LegislativeProvider, SearchPage, SearchQuery } from "../providers/types.js";
import { assertCapability } from "../providers/types.js";
import { ingestRecord } from "./ingest-record.js";
import { markRawFailed, markRawParsed, storeRawDocument } from "./raw-store.js";

export interface ImportSummary {
  importJobId: string;
  status: "SUCCEEDED" | "PARTIAL" | "FAILED";
  firstPage: number;
  lastPage: number | null;
  pagesFetched: number;
  recordsSeen: number;
  actsCreated: number;
  versionsCreated: number;
  unchanged: number;
  conflicts: number;
  recordsFailed: number;
  /** True when the scan ended because of maxPages, not because the source ran out of results. */
  reachedPageLimit: boolean;
}

export async function ensureSource(db: Db, provider: LegislativeProvider): Promise<LegislativeSource> {
  return db.legislativeSource.upsert({
    where: { code: provider.code },
    create: { code: provider.code, name: provider.name, baseUrl: provider.baseUrl, authoritative: provider.authoritative },
    update: { name: provider.name, baseUrl: provider.baseUrl, authoritative: provider.authoritative },
  });
}

export async function createImportJob(
  db: Db,
  provider: LegislativeProvider,
  args: { kind: ImportJobKind; params: Prisma.InputJsonValue; triggeredBy: string },
): Promise<string> {
  const source = await ensureSource(db, provider);
  const job = await db.importJob.create({
    data: { sourceId: source.id, kind: args.kind, params: args.params, triggeredBy: args.triggeredBy },
  });
  return job.id;
}

export async function jobLog(
  db: Db,
  importJobId: string | null,
  level: LogLevel,
  event: string,
  message: string,
  data?: Record<string, unknown>,
): Promise<void> {
  await db.syncLog.create({
    data: { importJobId, level, event, message, ...(data ? { data: data as Prisma.InputJsonValue } : {}) },
  });
}

export function searchCheckpointKey(query: SearchQuery): string {
  return `search:${fingerprint(query)}`;
}

export interface RunSearchImportArgs {
  db: Db;
  provider: LegislativeProvider;
  importJobId: string;
  query: SearchQuery;
  maxPages: number;
  /** Continue from the stored checkpoint instead of page 1. */
  resume?: boolean;
  /** Read a window starting at this page. The query's own checkpoint is then neither used nor moved. */
  fromPage?: number;
  signal?: AbortSignal;
  logger?: Logger;
  now?: () => Date;
}

/**
 * Paged search import. Every response is stored raw before parsing; every
 * record goes through ingestRecord; the checkpoint advances only after a page
 * has been fully processed, so a crash resumes at the first unfinished page.
 */
export async function runSearchImport(args: RunSearchImportArgs): Promise<ImportSummary> {
  const { db, provider, importJobId, query } = args;
  const log = args.logger ?? silentLogger;
  assertCapability(provider, "search");
  if (args.maxPages < 1) throw new RangeError("maxPages must be >= 1");

  const source = await ensureSource(db, provider);
  const qfp = fingerprint(query);
  const checkpointKey = searchCheckpointKey(query);

  const checkpoint = await db.syncCheckpoint.findUnique({
    where: { sourceId_key: { sourceId: source.id, key: checkpointKey } },
  });
  const cursorPage = (checkpoint?.cursor as { nextPage?: number } | null)?.nextPage;
  const firstPage = args.fromPage ?? (args.resume && checkpoint && !checkpoint.completed && cursorPage ? cursorPage : 1);

  await db.importJob.update({
    where: { id: importJobId },
    data: { status: "RUNNING", startedAt: new Date(), finishedAt: null, errorCode: null, errorMessage: null, attempts: { increment: 1 } },
  });
  await jobLog(db, importJobId, "INFO", "import.started", `Search import from page ${firstPage}`, { query, firstPage, maxPages: args.maxPages });
  log.info({ importJobId, query, firstPage }, "import started");

  const summary: ImportSummary = {
    importJobId,
    status: "SUCCEEDED",
    firstPage,
    lastPage: null,
    pagesFetched: 0,
    recordsSeen: 0,
    actsCreated: 0,
    versionsCreated: 0,
    unchanged: 0,
    conflicts: 0,
    recordsFailed: 0,
    reachedPageLimit: false,
  };

  let page = firstPage;
  let finished = false;
  for (; page < firstPage + args.maxPages; page++) {
    if (args.signal?.aborted) throw args.signal.reason ?? new Error("aborted");

    let result: SearchPage;
    try {
      result = await provider.searchPage(query, page, args.signal);
    } catch (err) {
      await failJob(db, source, importJobId, page, qfp, err, summary);
      log.error({ importJobId, page, err }, "page fetch failed");
      throw err;
    }

    const { doc: pageRaw } = await storeRawDocument(db, {
      sourceId: source.id,
      kind: "SEARCH_RESPONSE",
      sourceKey: `search:${qfp}:p${page}`,
      body: result.raw.body,
      fetchedAt: result.raw.fetchedAt,
      httpStatus: result.raw.httpStatus,
      contentType: result.raw.contentType,
      requestFingerprint: qfp,
      requestSummary: result.raw.requestSummary as Prisma.InputJsonValue,
      importJobId,
    });
    await markRawParsed(db, pageRaw.id);

    for (const failure of result.failures) {
      const { doc } = await storeRawDocument(db, {
        sourceId: source.id,
        kind: "ACT_RECORD",
        sourceKey: `unparsed:${qfp}:p${page}:${failure.index}`,
        body: failure.rawFragment,
        fetchedAt: result.raw.fetchedAt,
        parentId: pageRaw.id,
        importJobId,
      });
      await markRawFailed(db, doc.id, failure.reason);
      await db.validationError.create({
        data: { rawSourceDocumentId: doc.id, ruleCode: "PARSE_RECORD_FAILED", severity: "ERROR", message: failure.reason },
      });
      await db.reviewTask.create({ data: { kind: "PARSE_FAILURE", payload: { rawSourceDocumentId: doc.id, reason: failure.reason } } });
      summary.recordsFailed++;
      summary.recordsSeen++;
    }

    for (const record of result.records) {
      summary.recordsSeen++;
      const outcome = await ingestRecord({
        db,
        source,
        record,
        fetchedAt: result.raw.fetchedAt,
        importJobId,
        parentRawId: pageRaw.id,
        ...(args.now ? { now: args.now } : {}),
      });
      switch (outcome.kind) {
        case "created":
          summary.actsCreated++;
          summary.versionsCreated++;
          break;
        case "new-version":
          summary.versionsCreated++;
          await jobLog(db, importJobId, outcome.suspicious ? "WARN" : "INFO", "act.new_version", `New version for ${record.sourceIdentifier}`, outcome);
          break;
        case "unchanged":
          summary.unchanged++;
          break;
        case "conflict":
          summary.conflicts++;
          await jobLog(db, importJobId, "WARN", "act.conflict", `Conflicting text for ${record.sourceIdentifier}`, outcome);
          break;
        case "failed":
          summary.recordsFailed++;
          await jobLog(db, importJobId, "ERROR", "act.failed", outcome.reason, { sourceIdentifier: record.sourceIdentifier, rawDocumentId: outcome.rawDocumentId });
          break;
      }
    }

    summary.pagesFetched++;
    summary.lastPage = page;
    if (args.fromPage === undefined) {
      await db.syncCheckpoint.upsert({
        where: { sourceId_key: { sourceId: source.id, key: checkpointKey } },
        create: { sourceId: source.id, key: checkpointKey, cursor: { nextPage: page + 1, query: query as Prisma.InputJsonValue }, completed: result.isLastPage },
        update: { cursor: { nextPage: page + 1, query: query as Prisma.InputJsonValue }, completed: result.isLastPage },
      });
    }
    await db.importJob.update({
      where: { id: importJobId },
      data: {
        pagesFetched: { increment: 1 },
        recordsSeen: summary.recordsSeen,
        actsCreated: summary.actsCreated,
        versionsCreated: summary.versionsCreated,
        unchanged: summary.unchanged,
        recordsFailed: summary.recordsFailed,
      },
    });

    // The source also answers short or empty pages in the middle of a year's list
    // (2026-12-29), so a window is read to its end; only an open-ended import stops here.
    if (result.isLastPage && args.fromPage === undefined) {
      finished = true;
      break;
    }
  }

  // A window ends where it was asked to end; nothing was left unread by surprise.
  summary.reachedPageLimit = !finished && args.fromPage === undefined;
  summary.status = summary.recordsFailed > 0 ? "PARTIAL" : "SUCCEEDED";
  await db.importJob.update({ where: { id: importJobId }, data: { status: summary.status, finishedAt: new Date() } });
  await db.legislativeSource.update({
    where: { id: source.id },
    data: { availability: "AVAILABLE", availabilityDetail: "Last import succeeded", availabilityCheckedAt: new Date() },
  });
  await jobLog(
    db,
    importJobId,
    summary.reachedPageLimit || summary.recordsFailed ? "WARN" : "INFO",
    "import.finished",
    summary.reachedPageLimit
      ? `Stopped at page limit (${args.maxPages}); next page to fetch is ${(summary.lastPage ?? firstPage - 1) + 1}`
      : "Import finished",
    summary as unknown as Record<string, unknown>,
  );
  log.info({ ...summary }, "import finished");
  return summary;
}

async function failJob(
  db: Db,
  source: LegislativeSource,
  importJobId: string,
  page: number,
  qfp: string,
  err: unknown,
  summary: ImportSummary,
): Promise<void> {
  const code = errorCode(err);
  const message = err instanceof Error ? err.message : String(err);

  // Keep whatever the source sent, even if unusable.
  if (err instanceof SourceError && err.rawPayload) {
    const { doc } = await storeRawDocument(db, {
      sourceId: source.id,
      kind: "SEARCH_RESPONSE",
      sourceKey: `search:${qfp}:p${page}`,
      body: err.rawPayload.body,
      fetchedAt: err.rawPayload.fetchedAt,
      httpStatus: err.rawPayload.httpStatus,
      contentType: err.rawPayload.contentType,
      requestFingerprint: qfp,
      requestSummary: err.rawPayload.requestSummary as Prisma.InputJsonValue,
      importJobId,
    });
    await markRawFailed(db, doc.id, `${code}: ${message}`);
  }

  summary.status = "FAILED";
  await db.importJob.update({
    where: { id: importJobId },
    data: { status: "FAILED", errorCode: code, errorMessage: message.slice(0, 4000), finishedAt: new Date() },
  });
  await jobLog(db, importJobId, "ERROR", "import.failed", message, { code, page, retryable: err instanceof SourceError ? err.retryable : false });

  if (err instanceof SourceError) {
    const availability =
      err.code === "SOURCE_ACCESS_DENIED" ? "ACCESS_DENIED" : err.code === "SOURCE_UNAVAILABLE" ? "UNAVAILABLE" : "DEGRADED";
    await db.legislativeSource.update({
      where: { id: source.id },
      data: { availability, availabilityDetail: `${code}: ${message}`.slice(0, 1000), availabilityCheckedAt: new Date() },
    });
  }
}

/**
 * Freshness check: acts not confirmed by their source since `olderThan` are
 * flagged POTENTIALLY_OUTDATED. The flag is lifted by the next successful
 * re-check (see ingestRecord). Text is never touched.
 */
export async function markStaleActs(db: Db, args: { sourceId?: string; olderThan: Date }): Promise<number> {
  const res = await db.legalAct.updateMany({
    where: {
      ...(args.sourceId ? { sourceId: args.sourceId } : {}),
      validationStatus: { in: ["VERIFIED", "PENDING"] },
      OR: [{ lastVerifiedAt: null }, { lastVerifiedAt: { lt: args.olderThan } }],
    },
    data: { validationStatus: "POTENTIALLY_OUTDATED" },
  });
  return res.count;
}

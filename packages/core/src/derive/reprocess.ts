import type { Db, Prisma, ValidationStatus } from "@lege/db";
import { formatIso } from "../text/romanian-dates.js";
import { BLOCKING_STATUSES, lockAct, openReviewTaskOnce } from "../ingest/ingest-record.js";
import { jobLog } from "../ingest/import-runner.js";
import { silentLogger, type Logger } from "../logger.js";
import { assessChange } from "../validation/rules.js";
import {
  baseSlugFor,
  DERIVATION_VERSION,
  diffDerivations,
  isEmptyChange,
  type DerivationChanges,
  type DerivedActMetadata,
} from "./derive.js";
import { actMetadataData, upsertPublication, writeDerivation } from "./derivation-store.js";
import { syncTitleRelationships } from "../relations/title-hints.js";
import { deriveStoredVersion } from "./stored-version.js";

type Tx = Prisma.TransactionClient;

export interface ReprocessArgs {
  db: Db;
  sourceId: string;
  /** ImportJob (kind REPROCESS) this run reports to. */
  importJobId: string;
  /** Only these acts. Default: every act of the source with an outdated derivation. */
  legalActIds?: string[];
  /** Most versions to examine in this run. */
  limit?: number;
  /** Compute and log differences, write nothing except the job record. */
  dryRun?: boolean;
  logger?: Logger;
  now?: () => Date;
  signal?: AbortSignal;
}

export type VersionOutcome =
  | "rederived" // new derivation stored and made current
  | "confirmed" // newer parser produced the identical output
  | "would-rederive" // dry run
  | "no-raw" // no stored source record to derive from (e.g. a manual correction)
  | "mismatch" // derived text hash or kind differs from the stored version: nothing written
  | "failed";

export interface ReprocessSummary {
  importJobId: string;
  status: "SUCCEEDED" | "PARTIAL";
  dryRun: boolean;
  examined: number;
  rederived: number;
  confirmed: number;
  /** Rederived versions whose articles, status or metadata actually differ (rest: hash-only, e.g. legacy rows). */
  withVisibleChanges: number;
  skippedNoRaw: number;
  mismatches: number;
  failed: number;
  /** Versions still outdated after the run: limit reached, aborted, or skipped (mismatch, failure, no raw). */
  remaining: number;
}

const DEFAULT_LIMIT = 500;

/**
 * Rebuilds derived data (articles, metadata, issues, status) from stored raw
 * records with the current parser. Never contacts a source and never changes
 * source text, a version's identity, an act's slug or which version is
 * current: disagreements there become DERIVATION_MISMATCH review tasks.
 */
export async function reprocessDerivations(args: ReprocessArgs): Promise<ReprocessSummary> {
  const { db, importJobId } = args;
  const log = args.logger ?? silentLogger;
  const now = args.now ?? (() => new Date());
  const limit = args.limit ?? DEFAULT_LIMIT;
  const dryRun = args.dryRun ?? false;

  const where = outdatedVersionsWhere(args.sourceId, args.legalActIds);
  const versions = await db.legalActVersion.findMany({
    where,
    // Earlier versions first: a version's change assessment reads its predecessor.
    orderBy: [{ legalActId: "asc" }, { sequence: "asc" }],
    take: limit,
    select: { id: true },
  });

  await db.importJob.update({ where: { id: importJobId }, data: { status: "RUNNING", startedAt: now(), attempts: { increment: 1 } } });
  await jobLog(db, importJobId, "INFO", "reprocess.started", `Reprocessing ${versions.length} version(s) with parser version ${DERIVATION_VERSION}`, {
    derivationVersion: DERIVATION_VERSION,
    dryRun,
    limit,
    legalActIds: args.legalActIds ?? null,
  });

  const s: ReprocessSummary = {
    importJobId,
    status: "SUCCEEDED",
    dryRun,
    examined: 0,
    rederived: 0,
    confirmed: 0,
    withVisibleChanges: 0,
    skippedNoRaw: 0,
    mismatches: 0,
    failed: 0,
    remaining: 0,
  };

  for (const { id } of versions) {
    if (args.signal?.aborted) break;
    s.examined++;
    let outcome: VersionOutcome;
    let visible = false;
    try {
      const r = await reprocessVersion(db, id, { importJobId, dryRun, now: now() });
      outcome = r.outcome;
      visible = r.visible;
    } catch (err) {
      outcome = "failed";
      const message = err instanceof Error ? err.message : String(err);
      log.error({ versionId: id, err: message }, "reprocess failed");
      await jobLog(db, importJobId, "ERROR", "reprocess.version_failed", message.slice(0, 2000), { versionId: id });
    }
    if (outcome === "rederived" || outcome === "would-rederive") s.rederived++;
    if (visible) s.withVisibleChanges++;
    if (outcome === "confirmed") s.confirmed++;
    if (outcome === "no-raw") s.skippedNoRaw++;
    if (outcome === "mismatch") s.mismatches++;
    if (outcome === "failed") s.failed++;
  }

  // Still outdated after this run. Includes mismatched, failed and raw-less
  // versions, which stay outdated until their cause is fixed.
  const outdated = await db.legalActVersion.count({ where });
  s.remaining = dryRun ? Math.max(0, outdated - s.examined) : outdated;
  s.status = s.failed || s.mismatches ? "PARTIAL" : "SUCCEEDED";

  await db.importJob.update({
    where: { id: importJobId },
    data: {
      status: s.status,
      finishedAt: now(),
      recordsSeen: s.examined,
      derivationsCreated: dryRun ? 0 : s.rederived,
      unchanged: s.confirmed,
      recordsFailed: s.failed + s.mismatches,
    },
  });
  await jobLog(db, importJobId, s.status === "SUCCEEDED" ? "INFO" : "WARN", "reprocess.finished", reprocessMessage(s), { ...s });
  log.info({ ...s }, "reprocess finished");
  return s;
}

function reprocessMessage(s: ReprocessSummary): string {
  const verb = s.dryRun ? "would rebuild" : "rebuilt";
  return `${s.examined} examined: ${verb} ${s.rederived} (${s.withVisibleChanges} with visible changes), ${s.confirmed} confirmed, ${s.mismatches} mismatches, ${s.skippedNoRaw} without raw record, ${s.failed} failed; ${s.remaining} outdated left`;
}

/** Versions whose current derivation was not produced or confirmed by this parser version. */
export function outdatedVersionsWhere(sourceId: string, legalActIds?: string[]): Prisma.LegalActVersionWhereInput {
  return {
    legalAct: { sourceId, ...(legalActIds ? { id: { in: legalActIds } } : {}) },
    OR: [{ currentDerivationId: null }, { currentDerivation: { checkedParserVersion: { lt: DERIVATION_VERSION } } }],
  };
}

async function reprocessVersion(
  db: Db,
  versionId: string,
  ctx: { importJobId: string; dryRun: boolean; now: Date },
): Promise<{ outcome: VersionOutcome; visible: boolean }> {
  const head = await db.legalActVersion.findUniqueOrThrow({
    where: { id: versionId },
    select: { legalAct: { select: { sourceId: true, sourceIdentifier: true } } },
  });

  return db.$transaction(
    async (tx) => {
      await lockAct(tx, head.legalAct.sourceId, head.legalAct.sourceIdentifier);
      // Separate queries: sibling includes would run in parallel on the transaction's
      // single connection (deprecated in pg, removed in pg 9).
      const version = await tx.legalActVersion.findUniqueOrThrow({ where: { id: versionId } });
      const act = await tx.legalAct.findUniqueOrThrow({ where: { id: version.legalActId }, include: { source: true } });
      const currentDerivation = version.currentDerivationId
        ? await tx.derivation.findUniqueOrThrow({ where: { id: version.currentDerivationId } })
        : null;
      const logData = { versionId, legalActId: act.id, slug: act.slug, sequence: version.sequence };

      // Re-check inside the lock: a concurrent run may have done it already.
      if (currentDerivation && currentDerivation.checkedParserVersion >= DERIVATION_VERSION) {
        return { outcome: "confirmed", visible: false };
      }
      const stored = await deriveStoredVersion(tx, version, { authoritative: act.source.authoritative, now: ctx.now });
      if (!stored.ok) {
        await jobLog(tx as unknown as Db, ctx.importJobId, "WARN", "reprocess.no_raw", "Version has no stored source record", logData);
        return { outcome: "no-raw", visible: false };
      }
      const d = stored.derived;
      const rawSourceDocumentId = stored.rawSourceDocumentId;

      // Source text and version identity are immutable. If today's parser reads
      // them differently, a person decides; nothing is written.
      const mismatches: Record<string, { stored: string; derived: string }> = {};
      if (d.normalized.contentHash !== version.contentHash) {
        mismatches["contentHash"] = { stored: version.contentHash, derived: d.normalized.contentHash };
      }
      if (d.output.version.kind !== version.kind) {
        mismatches["kind"] = { stored: version.kind, derived: d.output.version.kind };
      }
      if (Object.keys(mismatches).length) {
        if (!ctx.dryRun) {
          await openReviewTaskOnce(
            tx,
            act.id,
            "DERIVATION_MISMATCH",
            { versionId, derivationVersion: DERIVATION_VERSION, mismatches, rawSourceDocumentId },
            { path: "versionId", equals: versionId },
          );
        }
        await jobLog(tx as unknown as Db, ctx.importJobId, "WARN", "reprocess.mismatch", `Derived ${Object.keys(mismatches).join(", ")} differ from the stored version`, {
          ...logData,
          mismatches,
        });
        return { outcome: "mismatch", visible: false };
      }

      if (currentDerivation?.outputHash === d.outputHash) {
        if (!ctx.dryRun) {
          await tx.derivation.update({ where: { id: currentDerivation.id }, data: { checkedParserVersion: DERIVATION_VERSION } });
        }
        return { outcome: "confirmed", visible: false };
      }

      // Same rule as ingestion (R10): a version that looks like a broken
      // replacement of its predecessor needs review.
      let status: ValidationStatus = d.status;
      const previous = await tx.legalActVersion.findFirst({
        where: { legalActId: act.id, sequence: { lt: version.sequence } },
        orderBy: { sequence: "desc" },
        select: { normalizedContent: true, currentDerivationId: true },
      });
      if (previous && (status === "VERIFIED" || status === "PENDING")) {
        const prevArticles = previous.currentDerivationId
          ? await tx.articleVersion.findMany({
              where: { derivationId: previous.currentDerivationId },
              select: { contentHash: true, article: { select: { articleKey: true } } },
            })
          : [];
        const assessment = assessChange(
          { normalizedContent: previous.normalizedContent, articles: prevArticles.map((a) => ({ key: a.article.articleKey, contentHash: a.contentHash })) },
          { normalizedContent: d.normalized.normalizedContent, articles: d.output.articles.map((a) => ({ key: a.key, contentHash: a.contentHash })) },
        );
        if (assessment.suspicious) status = "REQUIRES_REVIEW";
      }

      const isCurrent = act.currentVersionId === version.id;
      const before = await storedState(tx, version.currentDerivationId, isCurrent ? act : null);
      const changes = diffDerivations(
        { ...before, status: version.validationStatus, validFrom: version.validFrom ? version.validFrom.toISOString().slice(0, 10) : null },
        { ...d.output, status },
      );
      const visible = !isEmptyChange(changes);
      const summary = summarizeChanges(changes);

      if (ctx.dryRun) {
        if (visible) {
          await jobLog(tx as unknown as Db, ctx.importJobId, "INFO", "reprocess.would_change", "Derivation would change", { ...logData, ...summary });
        }
        return { outcome: "would-rederive", visible };
      }

      const derivation = await writeDerivation(tx, {
        legalActId: act.id,
        versionId,
        rawSourceDocumentId,
        derived: d,
        origin: "reprocess",
        importJobId: ctx.importJobId,
        changes,
        now: ctx.now,
      });
      await tx.legalActVersion.update({ where: { id: versionId }, data: { validationStatus: status } });

      if (isCurrent) {
        await applyToAct(tx, act, d.output.act, d.normalized.sourceUrl, status, version.sequence);
        const derivedSlug = baseSlugFor(d.normalized);
        if (act.slug !== derivedSlug && act.slug !== `${derivedSlug}-${act.sourceIdentifier}`) {
          // Public URLs stay stable; a person decides about a redirect.
          await openReviewTaskOnce(
            tx,
            act.id,
            "DERIVATION_MISMATCH",
            { versionId, derivationVersion: DERIVATION_VERSION, mismatches: { slug: { stored: act.slug, derived: derivedSlug } } },
            { path: "versionId", equals: versionId },
          );
        }
      }

      await syncValidationTask(tx, act.id, versionId, status, d.issues.filter((i) => i.severity !== "INFO").map((i) => i.ruleCode), derivation.id);

      if (visible) {
        await jobLog(tx as unknown as Db, ctx.importJobId, "INFO", "reprocess.changed", "Derivation rebuilt with changes", {
          ...logData,
          derivationId: derivation.id,
          ...summary,
        });
      }
      return { outcome: "rederived", visible };
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
}

/** What the stored derivation (and, for the current version, the act row) says today. */
async function storedState(
  tx: Tx,
  derivationId: string | null,
  act: {
    actType: string;
    rawActType: string;
    actNumber: string | null;
    actYear: number | null;
    actDate: Date | null;
    title: string;
    issuingAuthority: string | null;
    entryIntoForceDate: Date | null;
    entryIntoForceDateSource: string | null;
  } | null,
) {
  // Sequential: an interactive transaction runs on one connection.
  const articles = derivationId
    ? await tx.articleVersion.findMany({
        where: { derivationId },
        select: { heading: true, contentHash: true, position: true, article: { select: { articleKey: true } } },
      })
    : [];
  const issues = derivationId ? await tx.validationError.findMany({ where: { derivationId }, select: { ruleCode: true } }) : [];
  const day = (d: Date | null) => (d ? formatIso({ year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() }) : null);
  return {
    articles: articles.map((a) => ({ key: a.article.articleKey, heading: a.heading, contentHash: a.contentHash, position: a.position })),
    issueCodes: issues.map((i) => i.ruleCode),
    act: act
      ? ({
          actType: act.actType,
          rawActType: act.rawActType,
          actNumber: act.actNumber,
          actYear: act.actYear,
          actDate: day(act.actDate),
          title: act.title,
          issuingAuthority: act.issuingAuthority,
          entryIntoForceDate: day(act.entryIntoForceDate),
          entryIntoForceDateSource: act.entryIntoForceDateSource,
        } satisfies Partial<Record<keyof DerivedActMetadata, unknown>>)
      : null,
  };
}

async function applyToAct(
  tx: Tx,
  act: { id: string; validationStatus: ValidationStatus },
  meta: DerivedActMetadata,
  sourceUrl: string,
  status: ValidationStatus,
  sequence: number,
): Promise<void> {
  const publicationId = await upsertPublication(tx, meta);
  // Source-level states are not the parser's to clear: a conflict needs a
  // person, staleness needs a fetch. A REQUIRES_REVIEW act with a newer,
  // not-yet-accepted version (R10) also stays as it is.
  const newerPending = await tx.legalActVersion.count({ where: { legalActId: act.id, sequence: { gt: sequence } } });
  const keep =
    act.validationStatus === "CONFLICTING_SOURCES" ||
    act.validationStatus === "POTENTIALLY_OUTDATED" ||
    (newerPending > 0 && act.validationStatus === "REQUIRES_REVIEW");
  await tx.legalAct.update({
    where: { id: act.id },
    data: {
      ...actMetadataData(meta, sourceUrl, publicationId),
      ...(keep ? {} : { validationStatus: status }),
      isIndexable: status === "VERIFIED" && act.validationStatus !== "CONFLICTING_SOURCES",
    },
  });
  await syncTitleRelationships(tx, act.id);
}

/**
 * Keeps VALIDATION_FAILED tasks in line with the new reading: opened when the
 * version is now blocked, resolved when the issues that blocked it are gone.
 */
async function syncValidationTask(
  tx: Tx,
  legalActId: string,
  versionId: string,
  status: ValidationStatus,
  issueCodes: string[],
  derivationId: string,
): Promise<void> {
  if (BLOCKING_STATUSES.includes(status)) {
    await openReviewTaskOnce(
      tx,
      legalActId,
      "VALIDATION_FAILED",
      { versionId, issues: issueCodes, origin: "reprocess", derivationId },
      { path: "versionId", equals: versionId },
    );
    return;
  }
  const resolution = `Issues no longer reported after reprocessing with parser version ${DERIVATION_VERSION} (derivation ${derivationId})`;
  for (const key of ["versionId", "newVersionId"]) {
    await tx.reviewTask.updateMany({
      where: {
        legalActId,
        kind: "VALIDATION_FAILED",
        status: { in: ["OPEN", "IN_PROGRESS"] },
        payload: { path: [key], equals: versionId },
      },
      data: { status: "RESOLVED", resolvedAt: new Date(), resolution },
    });
  }
}

const MAX_KEYS = 20;
function summarizeChanges(c: DerivationChanges) {
  const head = (xs: string[]) => ({ count: xs.length, keys: xs.slice(0, MAX_KEYS) });
  return {
    articles: { added: head(c.addedArticles), removed: head(c.removedArticles), changed: head(c.changedArticles) },
    status: c.statusBefore === c.statusAfter ? null : [c.statusBefore, c.statusAfter],
    metadata: c.metadata,
    validFrom: c.validFrom,
    issuesAdded: c.issuesAdded,
    issuesRemoved: c.issuesRemoved,
  };
}

export async function createReprocessJob(
  db: Db,
  args: { sourceId: string; params: { legalActIds?: string[]; limit?: number; dryRun?: boolean }; triggeredBy: string },
): Promise<string> {
  const job = await db.importJob.create({
    data: {
      sourceId: args.sourceId,
      kind: "REPROCESS",
      params: { ...args.params, derivationVersion: DERIVATION_VERSION } as Prisma.InputJsonValue,
      triggeredBy: args.triggeredBy,
    },
  });
  return job.id;
}

/** Outdated-derivation counts per source, for the admin overview and the CLI. */
export async function countOutdatedDerivations(db: Db, sourceId: string): Promise<number> {
  return db.legalActVersion.count({ where: outdatedVersionsWhere(sourceId) });
}

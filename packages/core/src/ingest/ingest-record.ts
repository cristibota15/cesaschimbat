import type { Db, LegislativeSource, Prisma, ValidationStatus } from "@lege/db";
import { baseSlugFor, deriveRecord, type Derived } from "../derive/derive.js";
import { actMetadataData, isoToDate, upsertPublication, writeDerivation } from "../derive/derivation-store.js";
import { linkIncomingHints, syncTitleRelationships } from "../relations/title-hints.js";
import { sourceAncestor } from "../derive/stored-version.js";
import { notifyFollowers } from "../accounts/accounts.js";
import type { NormalizedAct } from "../normalize/record.js";
import type { SourceActRecord } from "../providers/types.js";
import { assessChange } from "../validation/rules.js";
import { markRawFailed, markRawParsed, storeRawDocument } from "./raw-store.js";

export type RecordOutcome =
  | { kind: "created"; legalActId: string; versionId: string; validationStatus: ValidationStatus }
  | { kind: "unchanged"; legalActId: string }
  | {
      kind: "new-version";
      legalActId: string;
      versionId: string;
      becameCurrent: boolean;
      suspicious: boolean;
      validationStatus: ValidationStatus;
    }
  | { kind: "conflict"; legalActId: string; matchedVersionId: string }
  | { kind: "failed"; reason: string; rawDocumentId: string };

export interface IngestRecordArgs {
  db: Db;
  source: LegislativeSource;
  record: SourceActRecord;
  fetchedAt: Date;
  importJobId?: string | null;
  parentRawId?: string | null;
  now?: () => Date;
}

type Tx = Prisma.TransactionClient;

export const BLOCKING_STATUSES: ValidationStatus[] = ["REQUIRES_REVIEW", "FAILED_VALIDATION", "CONFLICTING_SOURCES"];

/**
 * Idempotent ingestion of one source record. See DATA_INTEGRITY.md for the
 * rules implemented here. Re-ingesting identical content changes only
 * lastFetchedAt / lastVerifiedAt.
 */
export async function ingestRecord(args: IngestRecordArgs): Promise<RecordOutcome> {
  const { db, source, record } = args;
  const now = args.now ?? (() => new Date());

  const { doc: raw } = await storeRawDocument(db, {
    sourceId: source.id,
    kind: "ACT_RECORD",
    sourceKey: `act:${record.sourceIdentifier}`,
    body: record.rawFragment,
    fetchedAt: args.fetchedAt,
    parentId: args.parentRawId ?? null,
    importJobId: args.importJobId ?? null,
  });

  let derived: Derived;
  try {
    derived = deriveRecord(record, { authoritative: source.authoritative, now: now() });
  } catch (err) {
    const reason = `Normalization failed: ${err instanceof Error ? err.message : String(err)}`;
    await recordFailure(db, raw.id, reason);
    return { kind: "failed", reason, rawDocumentId: raw.id };
  }

  try {
    const outcome = await withUniqueRetry(() =>
      db.$transaction(
        async (tx) => {
          await lockAct(tx, source.id, record.sourceIdentifier);
          return applyRecord(tx, { ...args, now }, raw.id, derived);
        },
        { timeout: 60_000, maxWait: 10_000 },
      ),
    );
    await markRawParsed(db, raw.id);
    await resolveEarlierFailures(db, raw.id, args.importJobId ?? null);
    return outcome;
  } catch (err) {
    const reason = `Persisting failed: ${err instanceof Error ? err.message : String(err)}`;
    await recordFailure(db, raw.id, reason);
    return { kind: "failed", reason, rawDocumentId: raw.id };
  }
}

async function recordFailure(db: Db, rawId: string, reason: string): Promise<void> {
  await markRawFailed(db, rawId, reason);
  await db.validationError.create({
    data: { rawSourceDocumentId: rawId, ruleCode: "INGEST_FAILED", severity: "ERROR", message: reason.slice(0, 4000) },
  });
  await db.reviewTask.create({ data: { kind: "PARSE_FAILURE", payload: { rawSourceDocumentId: rawId, reason } } });
}

/** A raw record that failed before and now ingested cleanly: close its failure records. */
async function resolveEarlierFailures(db: Db, rawId: string, importJobId: string | null): Promise<void> {
  const now = new Date();
  await db.validationError.updateMany({
    where: { rawSourceDocumentId: rawId, ruleCode: "INGEST_FAILED", resolvedAt: null },
    data: { resolvedAt: now },
  });
  await db.reviewTask.updateMany({
    where: {
      kind: "PARSE_FAILURE",
      status: { in: ["OPEN", "IN_PROGRESS"] },
      payload: { path: ["rawSourceDocumentId"], equals: rawId },
    },
    data: {
      status: "RESOLVED",
      resolvedAt: now,
      resolution: `Ingested successfully on retry${importJobId ? ` (import job ${importJobId})` : ""}`,
    },
  });
}

async function withUniqueRetry<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if ((err as { code?: string }).code === "P2002") return fn();
    throw err;
  }
}

/** Serialises all writes for one act (ingestion and reprocessing). */
export async function lockAct(tx: Tx, sourceId: string, sourceIdentifier: string): Promise<void> {
  const key = `legal-act:${sourceId}:${sourceIdentifier}`;
  await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))) AS l`;
}

async function applyRecord(
  tx: Tx,
  args: IngestRecordArgs & { now: () => Date },
  rawId: string,
  d: Derived,
): Promise<RecordOutcome> {
  const { source } = args;
  const now = args.now();
  const n = d.normalized;
  const { status, issues } = d;

  const act = await tx.legalAct.findUnique({
    where: { sourceId_sourceIdentifier: { sourceId: source.id, sourceIdentifier: n.sourceIdentifier } },
    include: {
      versions: { select: { id: true, contentHash: true, sequence: true, validationStatus: true, kind: true, basedOnVersionId: true } },
    },
  });

  if (!act) {
    return createAct(tx, args, rawId, d, now);
  }

  const match = act.versions.find((v) => v.contentHash === n.contentHash);
  if (match) {
    if (match.id === act.currentVersionId) {
      const currentStatus = match.validationStatus;
      await tx.legalAct.update({
        where: { id: act.id },
        data: {
          lastFetchedAt: now,
          lastVerifiedAt: now,
          // A successful re-check lifts a staleness flag set by the freshness job.
          ...(act.validationStatus === "POTENTIALLY_OUTDATED" ? { validationStatus: currentStatus } : {}),
        },
      });
      await flagMetadataDrift(tx, act, n);
      return { kind: "unchanged", legalActId: act.id };
    }
    const shown = act.versions.find((v) => v.id === act.currentVersionId);
    if (shown?.kind === "MANUAL_CORRECTION" && (await sourceAncestor(tx, shown.basedOnVersionId))?.id === match.id) {
      // The source still returns the text a person corrected: the expected
      // state after a correction, not a regression (R3, R11). The source has
      // confirmed the corrected text's basis, so staleness is lifted.
      await tx.legalAct.update({
        where: { id: act.id },
        data: {
          lastFetchedAt: now,
          lastVerifiedAt: now,
          ...(act.validationStatus === "POTENTIALLY_OUTDATED" ? { validationStatus: shown.validationStatus } : {}),
        },
      });
      await flagMetadataDrift(tx, act, n);
      return { kind: "unchanged", legalActId: act.id };
    }
    const latest = Math.max(...act.versions.map((v) => v.sequence));
    if (match.sequence === latest) {
      // Same pending (not yet current) text as last time: nothing new.
      await tx.legalAct.update({ where: { id: act.id }, data: { lastFetchedAt: now } });
      return { kind: "unchanged", legalActId: act.id };
    }
    // The source now returns a text we had already seen superseded.
    await tx.legalAct.update({
      where: { id: act.id },
      data: { lastFetchedAt: now, validationStatus: "CONFLICTING_SOURCES", isIndexable: false },
    });
    await openReviewTaskOnce(tx, act.id, "CONFLICTING_SOURCES", {
      reason: "Source returned a previously superseded text",
      matchedVersionId: match.id,
      currentVersionId: act.currentVersionId,
      rawSourceDocumentId: rawId,
    });
    return { kind: "conflict", legalActId: act.id, matchedVersionId: match.id };
  }

  // New text for an existing act.
  const current = act.currentVersionId
    ? await tx.legalActVersion.findUnique({ where: { id: act.currentVersionId } })
    : null;
  // Compare with what is shown for the current text: its current derivation only.
  const currentArticles = current?.currentDerivationId
    ? await tx.articleVersion.findMany({
        where: { derivationId: current.currentDerivationId },
        select: { contentHash: true, article: { select: { articleKey: true } } },
      })
    : [];

  const assessment = current
    ? assessChange(
        {
          normalizedContent: current.normalizedContent,
          articles: currentArticles.map((av) => ({ key: av.article.articleKey, contentHash: av.contentHash })),
        },
        {
          normalizedContent: n.normalizedContent,
          articles: n.structure.articles.map((a) => ({ key: a.key, contentHash: a.contentHash })),
        },
      )
    : null;

  let versionStatus = status;
  if (assessment?.suspicious && (versionStatus === "VERIFIED" || versionStatus === "PENDING")) {
    versionStatus = "REQUIRES_REVIEW";
  }
  const keepCurrent = current?.validationStatus === "VERIFIED" && BLOCKING_STATUSES.includes(versionStatus);

  const sequence = Math.max(0, ...act.versions.map((v) => v.sequence)) + 1;
  const publicationId = await upsertPublication(tx, d.output.act);
  const version = await createVersion(tx, act.id, sequence, rawId, d, versionStatus, publicationId, args.fetchedAt);
  await writeDerivation(tx, {
    legalActId: act.id,
    versionId: version.id,
    rawSourceDocumentId: rawId,
    derived: d,
    origin: "ingest",
    importJobId: args.importJobId ?? null,
    changes: null,
    now,
  });

  if (keepCurrent) {
    await tx.legalAct.update({
      where: { id: act.id },
      data: { lastFetchedAt: now, validationStatus: "REQUIRES_REVIEW" },
    });
  } else {
    if (current) {
      await tx.legalActVersion.update({ where: { id: current.id }, data: { supersededAt: now } });
    }
    await tx.legalAct.update({
      where: { id: act.id },
      data: {
        ...actMetadataData(d.output.act, n.sourceUrl, publicationId),
        currentVersionId: version.id,
        validationStatus: versionStatus,
        isIndexable: versionStatus === "VERIFIED",
        lastFetchedAt: now,
        lastVerifiedAt: now,
      },
    });
  }

  if (!keepCurrent) await syncTitleRelationships(tx, act.id);

  if (!keepCurrent && current) {
    await notifyFollowers(tx, { legalActId: act.id, sequence: version.sequence, versionKind: version.kind, reason: "source" });
  }

  if (current?.kind === "MANUAL_CORRECTION" && !keepCurrent) {
    await tx.reviewTask.create({
      data: {
        kind: "CONTENT_CHANGED",
        legalActId: act.id,
        payload: {
          reason: "The source published a new text, which replaced a manual correction. Check whether the correction is still needed.",
          newVersionId: version.id,
          supersededCorrectionId: current.id,
        },
      },
    });
  }

  if (assessment?.suspicious || BLOCKING_STATUSES.includes(versionStatus)) {
    await tx.reviewTask.create({
      data: {
        kind: assessment?.suspicious ? "CONTENT_CHANGED" : "VALIDATION_FAILED",
        legalActId: act.id,
        payload: {
          newVersionId: version.id,
          previousVersionId: current?.id ?? null,
          becameCurrent: !keepCurrent,
          assessment: assessment ? (assessment as unknown as Prisma.InputJsonValue) : null,
          issues: issues.filter((i) => i.severity !== "INFO").map((i) => i.ruleCode),
        },
      },
    });
  }

  return {
    kind: "new-version",
    legalActId: act.id,
    versionId: version.id,
    becameCurrent: !keepCurrent,
    suspicious: assessment?.suspicious ?? false,
    validationStatus: versionStatus,
  };
}

async function createAct(
  tx: Tx,
  args: IngestRecordArgs,
  rawId: string,
  d: Derived,
  now: Date,
): Promise<RecordOutcome> {
  const { normalized: n, status, issues } = d;
  const publicationId = await upsertPublication(tx, d.output.act);
  const slug = await uniqueSlug(tx, n);
  const act = await tx.legalAct.create({
    data: {
      sourceId: args.source.id,
      sourceIdentifier: n.sourceIdentifier,
      slug,
      ...actMetadataData(d.output.act, n.sourceUrl, publicationId),
      validationStatus: status,
      isIndexable: status === "VERIFIED",
      firstDiscoveredAt: now,
      lastFetchedAt: now,
      lastVerifiedAt: now,
    },
  });
  const version = await createVersion(tx, act.id, 1, rawId, d, status, publicationId, args.fetchedAt);
  await syncTitleRelationships(tx, act.id);
  await linkIncomingHints(tx, act.id);
  await writeDerivation(tx, {
    legalActId: act.id,
    versionId: version.id,
    rawSourceDocumentId: rawId,
    derived: d,
    origin: "ingest",
    importJobId: args.importJobId ?? null,
    changes: null,
    now,
  });
  await tx.legalAct.update({ where: { id: act.id }, data: { currentVersionId: version.id } });
  if (BLOCKING_STATUSES.includes(status)) {
    await tx.reviewTask.create({
      data: {
        kind: "VALIDATION_FAILED",
        legalActId: act.id,
        payload: { versionId: version.id, issues: issues.filter((i) => i.severity !== "INFO").map((i) => i.ruleCode) },
      },
    });
  }
  return { kind: "created", legalActId: act.id, versionId: version.id, validationStatus: status };
}

async function uniqueSlug(tx: Tx, n: NormalizedAct): Promise<string> {
  const base = baseSlugFor(n);
  const taken = await tx.legalAct.findUnique({ where: { slug: base }, select: { id: true } });
  return taken ? `${base}-${n.sourceIdentifier}` : base;
}

function createVersion(
  tx: Tx,
  legalActId: string,
  sequence: number,
  rawId: string,
  d: Derived,
  status: ValidationStatus,
  publicationId: string | null,
  fetchedAt: Date,
) {
  const n = d.normalized;
  return tx.legalActVersion.create({
    data: {
      legalActId,
      sequence,
      kind: n.versionKind,
      originalContent: n.originalContent,
      normalizedContent: n.normalizedContent,
      contentHash: n.contentHash,
      originalContentHash: n.originalContentHash,
      title: n.title,
      sourceEffectiveDate: n.rawEffectiveDate,
      validFrom: isoToDate(d.output.version.validFrom),
      publicationId,
      validationStatus: status,
      rawSourceDocumentId: rawId,
      fetchedAt,
    },
  });
}

export async function openReviewTaskOnce(
  tx: Tx,
  legalActId: string,
  kind: "CONFLICTING_SOURCES" | "METADATA_CHANGED" | "DERIVATION_MISMATCH" | "VALIDATION_FAILED",
  payload: Record<string, unknown>,
  /** Narrows "already open" to tasks whose payload has this key/value (e.g. one per version). */
  match?: { path: string; equals: string },
): Promise<void> {
  const open = await tx.reviewTask.findFirst({
    where: {
      legalActId,
      kind,
      status: { in: ["OPEN", "IN_PROGRESS"] },
      ...(match ? { payload: { path: [match.path], equals: match.equals } } : {}),
    },
  });
  if (open) return;
  await tx.reviewTask.create({ data: { kind, legalActId, payload: payload as Prisma.InputJsonValue } });
}

/** Same text, different metadata (e.g. title). Flag it; do not overwrite silently. */
async function flagMetadataDrift(
  tx: Tx,
  act: { id: string; title: string; actNumber: string | null; rawActType: string },
  n: NormalizedAct,
): Promise<void> {
  const changes: Record<string, { stored: string | null; source: string | null }> = {};
  if (act.title !== n.title) changes["title"] = { stored: act.title, source: n.title };
  if (act.actNumber !== n.actNumber) changes["actNumber"] = { stored: act.actNumber, source: n.actNumber };
  if (act.rawActType !== n.rawActType) changes["rawActType"] = { stored: act.rawActType, source: n.rawActType };
  if (Object.keys(changes).length) {
    await openReviewTaskOnce(tx, act.id, "METADATA_CHANGED", { changes });
  }
}

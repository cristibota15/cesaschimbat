import type { Db, LegalAct, Prisma, ValidationStatus } from "@lege/db";
import { notifyFollowers } from "../accounts/accounts.js";
import { DERIVATION_VERSION } from "../derive/derive.js";
import { actMetadataData, upsertPublication, writeDerivation } from "../derive/derivation-store.js";
import { syncTitleRelationships } from "../relations/title-hints.js";
import { deriveStoredVersion } from "../derive/stored-version.js";
import { sha256 } from "../hash.js";
import { lockAct } from "../ingest/ingest-record.js";
import { normalizeDocumentText } from "../text/normalize.js";
import { assessChange } from "../validation/rules.js";

type Tx = Prisma.TransactionClient;

export type ReviewErrorKind = "not_found" | "conflict" | "invalid";

/** A refused review action. `code` is stable and returned to API clients. */
export class ReviewError extends Error {
  constructor(
    readonly kind: ReviewErrorKind,
    readonly code: string,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "ReviewError";
  }
}

/** Who acted. Until user accounts exist (Phase 4) this is a label, e.g. "admin-token:Ana Pop". */
export interface Actor {
  label: string;
  userId?: string | null;
}

const OPEN_TASK: Prisma.ReviewTaskWhereInput["status"] = { in: ["OPEN", "IN_PROGRESS"] };

export interface CloseTaskArgs {
  db: Db;
  taskId: string;
  outcome: "RESOLVED" | "DISMISSED";
  note: string;
  actor: Actor;
  now?: Date;
}

/** Resolve or dismiss an open review task. Closed tasks stay closed. Audited. */
export async function closeReviewTask(args: CloseTaskArgs) {
  const now = args.now ?? new Date();
  return args.db.$transaction(async (tx) => {
    const task = await tx.reviewTask.findUnique({ where: { id: args.taskId } });
    if (!task) throw new ReviewError("not_found", "REVIEW_TASK_NOT_FOUND", "Review task not found");
    const closed = await closeTask(tx, task.id, task.legalActId, args.outcome, args.note, args.actor, now);
    await audit(tx, args.actor, args.outcome === "RESOLVED" ? "review_task.resolved" : "review_task.dismissed", "ReviewTask", task.id, {
      kind: task.kind,
      legalActId: task.legalActId,
      note: args.note,
    });
    return closed;
  });
}

export interface AcceptVersionArgs {
  db: Db;
  legalActId: string;
  sequence: number;
  note: string;
  actor: Actor;
  /** An open task of this act to resolve with the same note. */
  reviewTaskId?: string;
  now?: Date;
}

export interface AcceptVersionResult {
  legalActId: string;
  versionId: string;
  sequence: number;
  previousVersionId: string | null;
  validationStatus: ValidationStatus;
  actValidationStatus: ValidationStatus;
}

/**
 * Makes a stored version the act's current one: a newer version held back by
 * R10, or an older one (rollback). The status is the version's own checks,
 * without the "suspicious change" hold a person just reviewed. Audited.
 */
export async function acceptVersion(args: AcceptVersionArgs): Promise<AcceptVersionResult> {
  const now = args.now ?? new Date();
  return withActLock(args.db, args.legalActId, async (tx, act) => {
    const version = await tx.legalActVersion.findUnique({
      where: { legalActId_sequence: { legalActId: act.id, sequence: args.sequence } },
    });
    if (!version) throw new ReviewError("not_found", "VERSION_NOT_FOUND", `Act has no version ${args.sequence}`);
    if (act.currentVersionId === version.id) {
      throw new ReviewError("conflict", "VERSION_ALREADY_CURRENT", `Version ${args.sequence} is already current`);
    }
    const derivation = version.currentDerivationId
      ? await tx.derivation.findUnique({ where: { id: version.currentDerivationId } })
      : null;
    if (!derivation || derivation.checkedParserVersion < DERIVATION_VERSION) {
      throw new ReviewError(
        "conflict",
        "DERIVATION_OUTDATED",
        `Version ${args.sequence} was derived by an older parser; run reprocess for this act first`,
        { parserVersion: derivation?.checkedParserVersion ?? null, required: DERIVATION_VERSION },
      );
    }
    const source = await tx.legislativeSource.findUniqueOrThrow({ where: { id: act.sourceId } });
    const stored = await deriveStoredVersion(tx, version, { authoritative: source.authoritative, now });
    if (!stored.ok) throw new ReviewError("conflict", "VERSION_NOT_DERIVABLE", "Version has no stored source record to derive metadata from");
    if (stored.derived.outputHash !== derivation.outputHash) {
      // Same parser version, different output: something is wrong; do not guess.
      throw new ReviewError("conflict", "DERIVATION_OUTDATED", "Stored derivation does not match a fresh derivation; run reprocess first");
    }
    const task = args.reviewTaskId ? await openTaskOfAct(tx, args.reviewTaskId, act.id) : null;

    const status = stored.derived.status;
    const previousVersionId = act.currentVersionId;
    if (previousVersionId) {
      await tx.legalActVersion.update({ where: { id: previousVersionId }, data: { supersededAt: now } });
    }
    await tx.legalActVersion.update({ where: { id: version.id }, data: { supersededAt: null, validationStatus: status } });
    const publicationId = await upsertPublication(tx, stored.derived.output.act);
    // A person chose the text, which settles a source conflict. Staleness is
    // about the source, so it stays until the next successful fetch.
    const actStatus = act.validationStatus === "POTENTIALLY_OUTDATED" ? act.validationStatus : status;
    await tx.legalAct.update({
      where: { id: act.id },
      data: {
        ...actMetadataData(stored.derived.output.act, stored.derived.normalized.sourceUrl, publicationId),
        currentVersionId: version.id,
        validationStatus: actStatus,
        isIndexable: status === "VERIFIED",
      },
    });
    await syncTitleRelationships(tx, act.id);
    if (task) await closeTask(tx, task.id, act.id, "RESOLVED", args.note, args.actor, now);
    await notifyFollowers(tx, { legalActId: act.id, sequence: version.sequence, versionKind: version.kind, reason: "accepted" });
    await audit(tx, args.actor, "version.accepted", "LegalAct", act.id, {
      sequence: version.sequence,
      versionId: version.id,
      previousVersionId,
      statusBefore: version.validationStatus,
      statusAfter: status,
      note: args.note,
      reviewTaskId: task?.id ?? null,
    });
    return {
      legalActId: act.id,
      versionId: version.id,
      sequence: version.sequence,
      previousVersionId,
      validationStatus: status,
      actValidationStatus: actStatus,
    };
  });
}

export interface TextEdit {
  /** Exact text in the current version's originalContent; must occur exactly once. */
  find: string;
  replace: string;
}

export interface CorrectionArgs {
  db: Db;
  legalActId: string;
  edits: TextEdit[];
  reason: string;
  actor: Actor;
  reviewTaskId?: string;
  now?: Date;
}

export interface CorrectionResult {
  legalActId: string;
  versionId: string;
  sequence: number;
  basedOnVersionId: string;
  validationStatus: ValidationStatus;
  assessment: ReturnType<typeof assessChange>;
}

/**
 * R3: corrects the current text with exact edits. The result is a new
 * MANUAL_CORRECTION version that becomes current; nothing is overwritten.
 * Its status can never be VERIFIED (the text is no longer what the source
 * returned), so it is not indexable. Audited.
 */
export async function createManualCorrection(args: CorrectionArgs): Promise<CorrectionResult> {
  const now = args.now ?? new Date();
  return withActLock(args.db, args.legalActId, async (tx, act) => {
    if (!act.currentVersionId) throw new ReviewError("conflict", "NO_CURRENT_VERSION", "Act has no current version to correct");
    const base = await tx.legalActVersion.findUniqueOrThrow({ where: { id: act.currentVersionId } });
    const text = applyEdits(base.originalContent, args.edits);
    const normalizedContent = normalizeDocumentText(text);
    const contentHash = sha256(normalizedContent);
    if (contentHash === base.contentHash) {
      throw new ReviewError("invalid", "NO_TEXT_CHANGE", "The edits do not change the normalized text");
    }
    const duplicate = await tx.legalActVersion.findFirst({
      where: { legalActId: act.id, contentHash, kind: "MANUAL_CORRECTION" },
      select: { sequence: true },
    });
    if (duplicate) {
      throw new ReviewError("conflict", "DUPLICATE_CORRECTION", `Version ${duplicate.sequence} already holds this corrected text`);
    }
    const task = args.reviewTaskId ? await openTaskOfAct(tx, args.reviewTaskId, act.id) : null;

    const last = await tx.legalActVersion.aggregate({ where: { legalActId: act.id }, _max: { sequence: true } });
    const version = await tx.legalActVersion.create({
      data: {
        legalActId: act.id,
        sequence: (last._max.sequence ?? 0) + 1,
        kind: "MANUAL_CORRECTION",
        originalContent: text,
        normalizedContent,
        contentHash,
        originalContentHash: sha256(text),
        title: base.title,
        sourceEffectiveDate: base.sourceEffectiveDate,
        publicationId: base.publicationId,
        validationStatus: "PENDING",
        fetchedAt: now,
        createdByUserId: args.actor.userId ?? null,
        createdByLabel: args.actor.label,
        correctionReason: args.reason,
        basedOnVersionId: base.id,
        correctionEdits: args.edits as unknown as Prisma.InputJsonValue,
      },
    });
    const stored = await deriveStoredVersion(tx, version, { authoritative: false, now });
    if (!stored.ok) throw new ReviewError("conflict", "VERSION_NOT_DERIVABLE", "The corrected version has no source record to derive metadata from");
    const d = stored.derived;
    await writeDerivation(tx, {
      legalActId: act.id,
      versionId: version.id,
      rawSourceDocumentId: stored.rawSourceDocumentId,
      derived: d,
      origin: "correction",
      importJobId: null,
      changes: null,
      now,
    });
    await tx.legalActVersion.update({ where: { id: version.id }, data: { validationStatus: d.status } });
    await tx.legalActVersion.update({ where: { id: base.id }, data: { supersededAt: now } });

    const baseArticles = base.currentDerivationId
      ? await tx.articleVersion.findMany({
          where: { derivationId: base.currentDerivationId },
          select: { contentHash: true, article: { select: { articleKey: true } } },
        })
      : [];
    const assessment = assessChange(
      { normalizedContent: base.normalizedContent, articles: baseArticles.map((a) => ({ key: a.article.articleKey, contentHash: a.contentHash })) },
      { normalizedContent, articles: d.output.articles.map((a) => ({ key: a.key, contentHash: a.contentHash })) },
    );

    const publicationId = await upsertPublication(tx, d.output.act);
    await tx.legalAct.update({
      where: { id: act.id },
      data: {
        ...actMetadataData(d.output.act, d.normalized.sourceUrl, publicationId),
        currentVersionId: version.id,
        validationStatus: act.validationStatus === "POTENTIALLY_OUTDATED" ? act.validationStatus : d.status,
        isIndexable: false,
      },
    });
    await syncTitleRelationships(tx, act.id);
    if (task) await closeTask(tx, task.id, act.id, "RESOLVED", args.reason, args.actor, now);
    await notifyFollowers(tx, { legalActId: act.id, sequence: version.sequence, versionKind: version.kind, reason: "correction" });
    await audit(tx, args.actor, "version.corrected", "LegalAct", act.id, {
      versionId: version.id,
      sequence: version.sequence,
      basedOnVersionId: base.id,
      basedOnSequence: base.sequence,
      reason: args.reason,
      edits: args.edits.length,
      assessment,
      reviewTaskId: task?.id ?? null,
    });
    return {
      legalActId: act.id,
      versionId: version.id,
      sequence: version.sequence,
      basedOnVersionId: base.id,
      validationStatus: d.status,
      assessment,
    };
  });
}

/** Applies edits in order. Each `find` must occur exactly once in the text as it stands. */
export function applyEdits(text: string, edits: TextEdit[]): string {
  if (!edits.length) throw new ReviewError("invalid", "NO_EDITS", "At least one edit is required");
  let out = text;
  edits.forEach((e, index) => {
    if (!e.find) throw new ReviewError("invalid", "EDIT_EMPTY_FIND", `Edit ${index + 1}: find must not be empty`, { index });
    const first = out.indexOf(e.find);
    if (first === -1) throw new ReviewError("invalid", "EDIT_NOT_FOUND", `Edit ${index + 1}: text not found`, { index });
    if (out.indexOf(e.find, first + 1) !== -1) {
      throw new ReviewError("invalid", "EDIT_AMBIGUOUS", `Edit ${index + 1}: text occurs more than once; include more context`, { index });
    }
    out = out.slice(0, first) + e.replace + out.slice(first + e.find.length);
  });
  return out;
}

async function withActLock<T>(db: Db, legalActId: string, fn: (tx: Tx, act: LegalAct) => Promise<T>): Promise<T> {
  const head = await db.legalAct.findUnique({ where: { id: legalActId }, select: { sourceId: true, sourceIdentifier: true } });
  if (!head) throw new ReviewError("not_found", "ACT_NOT_FOUND", "Act not found");
  return db.$transaction(
    async (tx) => {
      await lockAct(tx, head.sourceId, head.sourceIdentifier);
      const act = await tx.legalAct.findUniqueOrThrow({ where: { id: legalActId } });
      return fn(tx, act);
    },
    { timeout: 120_000, maxWait: 10_000 },
  );
}

async function openTaskOfAct(tx: Tx, taskId: string, legalActId: string) {
  const task = await tx.reviewTask.findUnique({ where: { id: taskId } });
  if (!task) throw new ReviewError("not_found", "REVIEW_TASK_NOT_FOUND", "Review task not found");
  if (task.legalActId !== legalActId) throw new ReviewError("invalid", "REVIEW_TASK_OTHER_ACT", "Review task belongs to another act");
  if (task.status !== "OPEN" && task.status !== "IN_PROGRESS") {
    throw new ReviewError("conflict", "REVIEW_TASK_CLOSED", `Review task is already ${task.status}`);
  }
  return task;
}

async function closeTask(
  tx: Tx,
  taskId: string,
  legalActId: string | null,
  outcome: "RESOLVED" | "DISMISSED",
  note: string,
  actor: Actor,
  now: Date,
) {
  // Conditional update: two reviewers closing the same task cannot both win.
  const { count } = await tx.reviewTask.updateMany({
    where: { id: taskId, status: OPEN_TASK },
    data: { status: outcome, resolution: note, resolvedAt: now, resolvedByLabel: actor.label, resolvedById: actor.userId ?? null },
  });
  if (count === 0) {
    const current = await tx.reviewTask.findUniqueOrThrow({ where: { id: taskId }, select: { status: true } });
    throw new ReviewError("conflict", "REVIEW_TASK_CLOSED", `Review task is already ${current.status}`);
  }
  return { id: taskId, legalActId, status: outcome, resolvedAt: now.toISOString() };
}

async function audit(tx: Tx, actor: Actor, action: string, targetType: string, targetId: string, details: Record<string, unknown>) {
  await tx.auditLog.create({
    data: {
      actorUserId: actor.userId ?? null,
      actorLabel: actor.label,
      action,
      targetType,
      targetId,
      details: details as Prisma.InputJsonValue,
    },
  });
}

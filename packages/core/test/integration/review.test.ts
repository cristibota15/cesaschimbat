import type { Db, Prisma } from "@lege/db";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createReprocessJob, reprocessDerivations } from "../../src/derive/reprocess.js";
import { createImportJob, runSearchImport } from "../../src/ingest/import-runner.js";
import { acceptVersion, closeReviewTask, createManualCorrection, ReviewError, type Actor } from "../../src/review/review.js";
import { syntheticAct, syntheticSearchResponse, type SyntheticLegi } from "../helpers.js";
import { resetDb, ScriptedAuthoritativeProvider, testDb } from "./db.js";

const db: Db = testDb();
const actor: Actor = { label: "admin-token:test reviewer" };

afterAll(async () => {
  await db.$disconnect();
});

beforeEach(async () => {
  await resetDb(db);
});

/** SYNTHETIC: the default synthetic act without article 2, which R10 holds back as suspicious. */
const ONLY_ARTICLE_1 = " LEGE nr. 1 din 2 martie 2020 privind un act de TEST sintetic \n + \n Articolul 1   Prima prevedere de test. ";

async function ingest(records: SyntheticLegi[]) {
  const provider = new ScriptedAuthoritativeProvider(() => syntheticSearchResponse(records));
  const query = { title: "test" };
  const jobId = await createImportJob(db, provider, { kind: "TARGETED", params: { query } as unknown as Prisma.InputJsonValue, triggeredBy: "test" });
  return runSearchImport({ db, provider, importJobId: jobId, query, maxPages: 1 });
}

async function act() {
  const [a] = await db.legalAct.findMany({ include: { currentVersion: true } });
  return a!;
}

async function shownArticles(legalActId: string) {
  const a = await db.legalAct.findUniqueOrThrow({ where: { id: legalActId }, include: { currentVersion: true } });
  const avs = await db.articleVersion.findMany({
    where: { derivationId: a.currentVersion!.currentDerivationId! },
    orderBy: { position: "asc" },
    include: { article: true },
  });
  return avs.map((av) => [av.article.articleKey, av.content]);
}

async function rejects(p: Promise<unknown>, code: string, kind?: string) {
  const err = await p.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, `expected ReviewError ${code}`).toBeInstanceOf(ReviewError);
  expect((err as ReviewError).code).toBe(code);
  if (kind) expect((err as ReviewError).kind).toBe(kind);
}

/** Ingests v1, then a shrunken v2 that R10 keeps out of the current slot. */
async function heldBackVersion() {
  await ingest([syntheticAct(1001)]);
  await ingest([syntheticAct(1001, { Text: ONLY_ARTICLE_1 })]);
  const a = await act();
  const task = await db.reviewTask.findFirstOrThrow({ where: { kind: "CONTENT_CHANGED", legalActId: a.id } });
  return { a, task };
}

describe("closeReviewTask", () => {
  it("resolves an open task once, records who and why, and audits it", async () => {
    const { task } = await heldBackVersion();
    const closed = await closeReviewTask({ db, taskId: task.id, outcome: "RESOLVED", note: "Checked against MO 180/2020", actor });
    expect(closed.status).toBe("RESOLVED");
    expect(await db.reviewTask.findUniqueOrThrow({ where: { id: task.id } })).toMatchObject({
      status: "RESOLVED",
      resolution: "Checked against MO 180/2020",
      resolvedByLabel: actor.label,
    });
    expect(await db.auditLog.count({ where: { action: "review_task.resolved", targetId: task.id, actorLabel: actor.label } })).toBe(1);

    await rejects(closeReviewTask({ db, taskId: task.id, outcome: "DISMISSED", note: "again", actor }), "REVIEW_TASK_CLOSED", "conflict");
  });

  it("dismisses, and refuses unknown tasks", async () => {
    const { task } = await heldBackVersion();
    await closeReviewTask({ db, taskId: task.id, outcome: "DISMISSED", note: "Not a real change", actor });
    expect((await db.reviewTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe("DISMISSED");
    await rejects(closeReviewTask({ db, taskId: crypto.randomUUID(), outcome: "RESOLVED", note: "x", actor }), "REVIEW_TASK_NOT_FOUND", "not_found");
  });
});

describe("acceptVersion", () => {
  it("makes a held-back version current with its own status, and resolves the linked task", async () => {
    const { a, task } = await heldBackVersion();
    expect(a.currentVersion!.sequence).toBe(1);
    const v2 = await db.legalActVersion.findFirstOrThrow({ where: { legalActId: a.id, sequence: 2 } });
    expect(v2.validationStatus).toBe("REQUIRES_REVIEW");

    const r = await acceptVersion({ db, legalActId: a.id, sequence: 2, note: "Article 2 was repealed", actor, reviewTaskId: task.id });
    expect(r).toMatchObject({ sequence: 2, previousVersionId: a.currentVersionId, validationStatus: "VERIFIED", actValidationStatus: "VERIFIED" });

    const after = await act();
    expect(after).toMatchObject({ currentVersionId: v2.id, validationStatus: "VERIFIED", isIndexable: true });
    expect(after.currentVersion!.supersededAt).toBeNull();
    expect((await db.legalActVersion.findUniqueOrThrow({ where: { id: a.currentVersionId! } })).supersededAt).not.toBeNull();
    expect(await shownArticles(a.id)).toEqual([["1", "Prima prevedere de test."]]);
    expect((await db.reviewTask.findUniqueOrThrow({ where: { id: task.id } })).status).toBe("RESOLVED");
    const audit = await db.auditLog.findFirstOrThrow({ where: { action: "version.accepted" } });
    expect(audit.details).toMatchObject({ sequence: 2, statusBefore: "REQUIRES_REVIEW", statusAfter: "VERIFIED", note: "Article 2 was repealed" });
  });

  it("rolls back to an earlier version", async () => {
    const { a } = await heldBackVersion();
    await acceptVersion({ db, legalActId: a.id, sequence: 2, note: "accept", actor });
    await acceptVersion({ db, legalActId: a.id, sequence: 1, note: "rollback: v2 was a broken response", actor });
    const after = await act();
    expect(after.currentVersion!.sequence).toBe(1);
    expect(after.currentVersion!.supersededAt).toBeNull();
    expect(await shownArticles(a.id)).toHaveLength(2);
  });

  it("settles a source conflict but keeps a staleness flag", async () => {
    const { a } = await heldBackVersion();
    await db.legalAct.update({ where: { id: a.id }, data: { validationStatus: "CONFLICTING_SOURCES", isIndexable: false } });
    await acceptVersion({ db, legalActId: a.id, sequence: 2, note: "checked", actor });
    expect(await act()).toMatchObject({ validationStatus: "VERIFIED", isIndexable: true });

    await db.legalAct.update({ where: { id: a.id }, data: { validationStatus: "POTENTIALLY_OUTDATED" } });
    await acceptVersion({ db, legalActId: a.id, sequence: 1, note: "rollback", actor });
    expect((await act()).validationStatus).toBe("POTENTIALLY_OUTDATED");
  });

  it("refuses the current version, unknown versions and outdated derivations", async () => {
    const { a } = await heldBackVersion();
    await rejects(acceptVersion({ db, legalActId: a.id, sequence: 1, note: "x", actor }), "VERSION_ALREADY_CURRENT", "conflict");
    await rejects(acceptVersion({ db, legalActId: a.id, sequence: 9, note: "x", actor }), "VERSION_NOT_FOUND", "not_found");
    await rejects(acceptVersion({ db, legalActId: crypto.randomUUID(), sequence: 1, note: "x", actor }), "ACT_NOT_FOUND", "not_found");

    const v2 = await db.legalActVersion.findFirstOrThrow({ where: { legalActId: a.id, sequence: 2 } });
    const legacy = await db.derivation.create({
      data: { legalActVersionId: v2.id, parserVersion: 1, checkedParserVersion: 1, outputHash: "0".repeat(64), origin: "migration" },
    });
    await db.legalActVersion.update({ where: { id: v2.id }, data: { currentDerivationId: legacy.id } });
    await rejects(acceptVersion({ db, legalActId: a.id, sequence: 2, note: "x", actor }), "DERIVATION_OUTDATED", "conflict");
  });

  it("changes nothing when the linked task belongs to another act", async () => {
    await ingest([syntheticAct(1001), syntheticAct(1002)]);
    await ingest([syntheticAct(1001, { Text: ONLY_ARTICLE_1 }), syntheticAct(1002)]);
    const [a, b] = await db.legalAct.findMany({ orderBy: { sourceIdentifier: "asc" } });
    const otherTask = await db.reviewTask.create({ data: { kind: "METADATA_CHANGED", legalActId: b!.id, payload: {} } });

    await rejects(acceptVersion({ db, legalActId: a!.id, sequence: 2, note: "x", actor, reviewTaskId: otherTask.id }), "REVIEW_TASK_OTHER_ACT", "invalid");
    expect((await db.legalAct.findUniqueOrThrow({ where: { id: a!.id } })).currentVersionId).toBe(a!.currentVersionId);
    expect(await db.auditLog.count()).toBe(0);
  });
});

describe("createManualCorrection", () => {
  const fix = [{ find: "Prima prevedere de test.", replace: "Prima prevedere de test, corectată." }];

  it("stores the corrected text as a new MANUAL_CORRECTION version without touching the source version", async () => {
    await ingest([syntheticAct(1001)]);
    const before = await act();
    const r = await createManualCorrection({ db, legalActId: before.id, edits: fix, reason: "Typo confirmed in MO 180/2020", actor });
    expect(r).toMatchObject({ sequence: 2, basedOnVersionId: before.currentVersionId, validationStatus: "PENDING" });

    const after = await act();
    const v = after.currentVersion!;
    expect(v).toMatchObject({
      kind: "MANUAL_CORRECTION",
      basedOnVersionId: before.currentVersionId,
      createdByLabel: actor.label,
      correctionReason: "Typo confirmed in MO 180/2020",
      correctionEdits: fix,
      rawSourceDocumentId: null,
      title: before.currentVersion!.title,
    });
    // Never VERIFIED and never indexable: the text is not what the source returned.
    expect(after).toMatchObject({ validationStatus: "PENDING", isIndexable: false, slug: before.slug, actNumber: before.actNumber });
    expect(await shownArticles(after.id)).toEqual([
      ["1", "Prima prevedere de test, corectată."],
      ["2", expect.stringContaining("Primul alineat de test.")],
    ]);
    const derivation = await db.derivation.findUniqueOrThrow({ where: { id: v.currentDerivationId! } });
    expect(derivation.origin).toBe("correction");

    const source = await db.legalActVersion.findUniqueOrThrow({ where: { id: before.currentVersionId! } });
    expect(source.normalizedContent).toBe(before.currentVersion!.normalizedContent);
    expect(source.supersededAt).not.toBeNull();
    expect(await db.auditLog.count({ where: { action: "version.corrected", targetId: after.id } })).toBe(1);
  });

  it("rejects edits that are missing, ambiguous, empty or change nothing, and writes nothing", async () => {
    await ingest([syntheticAct(1001)]);
    const a = await act();
    const attempt = (edits: Array<{ find: string; replace: string }>) =>
      createManualCorrection({ db, legalActId: a.id, edits, reason: "test", actor });
    await rejects(attempt([{ find: "nu există în text", replace: "x" }]), "EDIT_NOT_FOUND", "invalid");
    await rejects(attempt([{ find: "de test", replace: "x" }]), "EDIT_AMBIGUOUS", "invalid");
    await rejects(attempt([{ find: "", replace: "x" }]), "EDIT_EMPTY_FIND", "invalid");
    await rejects(attempt([]), "NO_EDITS", "invalid");
    await rejects(attempt([{ find: "Prima prevedere", replace: "Prima  prevedere" }]), "NO_TEXT_CHANGE", "invalid");
    expect(await db.legalActVersion.count()).toBe(1);
    expect(await db.auditLog.count()).toBe(0);
  });

  it("treats the source still returning the corrected text as unchanged, not as a conflict", async () => {
    await ingest([syntheticAct(1001)]);
    const a = await act();
    await createManualCorrection({ db, legalActId: a.id, edits: fix, reason: "typo", actor });
    await db.legalAct.update({ where: { id: a.id }, data: { validationStatus: "POTENTIALLY_OUTDATED", lastVerifiedAt: new Date(0) } });

    const summary = await ingest([syntheticAct(1001)]);
    expect(summary).toMatchObject({ unchanged: 1, versionsCreated: 0, conflicts: 0 });
    const after = await act();
    expect(after.currentVersion!.kind).toBe("MANUAL_CORRECTION");
    expect(after.validationStatus).toBe("PENDING");
    expect(after.lastVerifiedAt!.getTime()).toBeGreaterThan(0);
    expect(await db.reviewTask.count({ where: { kind: "CONFLICTING_SOURCES" } })).toBe(0);
  });

  it("corrects a correction, and still recognises the original source text", async () => {
    await ingest([syntheticAct(1001)]);
    const a = await act();
    await createManualCorrection({ db, legalActId: a.id, edits: fix, reason: "first", actor });
    await createManualCorrection({ db, legalActId: a.id, edits: [{ find: "corectată", replace: "corectată din nou" }], reason: "second", actor });
    expect((await act()).currentVersion!.sequence).toBe(3);

    expect(await ingest([syntheticAct(1001)])).toMatchObject({ unchanged: 1, conflicts: 0 });
    await rejects(
      createManualCorrection({ db, legalActId: a.id, edits: [{ find: "corectată din nou", replace: "corectată" }], reason: "back", actor }),
      "DUPLICATE_CORRECTION",
      "conflict",
    );
  });

  it("lets a new source text replace a correction, and asks whether the correction is still needed", async () => {
    await ingest([syntheticAct(1001)]);
    const a = await act();
    const corr = await createManualCorrection({ db, legalActId: a.id, edits: fix, reason: "typo", actor });

    /** SYNTHETIC amendment of article 1. */
    const amended = syntheticAct(1001, {
      Text: " LEGE nr. 1 din 2 martie 2020 privind un act de TEST sintetic \n + \n Articolul 1   Prima prevedere de test, modificată. \n + \n Articolul 2   (1)   Primul alineat de test.    (2)   Al doilea alineat de test. ",
    });
    expect(await ingest([amended])).toMatchObject({ versionsCreated: 1 });
    const after = await act();
    expect(after.currentVersion!.kind).toBe("ORIGINAL");
    expect(after.validationStatus).toBe("VERIFIED");
    const task = await db.reviewTask.findFirstOrThrow({ where: { kind: "CONTENT_CHANGED" } });
    expect(task.payload).toMatchObject({ supersededCorrectionId: corr.versionId, newVersionId: after.currentVersionId });
  });

  it("is rebuilt by reprocess like any other version", async () => {
    await ingest([syntheticAct(1001)]);
    const a = await act();
    const corr = await createManualCorrection({ db, legalActId: a.id, edits: fix, reason: "typo", actor });
    const legacy = await db.derivation.create({
      data: { legalActVersionId: corr.versionId, parserVersion: 1, checkedParserVersion: 1, outputHash: "0".repeat(64), origin: "migration" },
    });
    await db.legalActVersion.update({ where: { id: corr.versionId }, data: { currentDerivationId: legacy.id } });

    const importJobId = await createReprocessJob(db, { sourceId: a.sourceId, params: {}, triggeredBy: "test" });
    const summary = await reprocessDerivations({ db, sourceId: a.sourceId, importJobId });
    expect(summary).toMatchObject({ examined: 1, rederived: 1, mismatches: 0 });
    expect(await shownArticles(a.id)).toContainEqual(["1", "Prima prevedere de test, corectată."]);
    expect((await act())).toMatchObject({ validationStatus: "PENDING", isIndexable: false });
  });
});

describe("database-level correction integrity", () => {
  it("rejects a correction without its basis, and rewriting correction data", async () => {
    await ingest([syntheticAct(1001)]);
    const a = await act();
    const base = a.currentVersion!;
    const row = {
      legalActId: a.id,
      sequence: 2,
      kind: "MANUAL_CORRECTION" as const,
      originalContent: "x",
      normalizedContent: "x",
      contentHash: "a".repeat(64),
      originalContentHash: "a".repeat(64),
      title: base.title,
      fetchedAt: new Date(),
    };
    await expect(db.legalActVersion.create({ data: row })).rejects.toThrow(/needs basedOnVersionId/);
    await expect(
      db.legalActVersion.create({ data: { ...row, kind: "ORIGINAL", basedOnVersionId: base.id } }),
    ).rejects.toThrow(/Only MANUAL_CORRECTION/);

    const corr = await createManualCorrection({ db, legalActId: a.id, edits: [{ find: "Prima prevedere de test.", replace: "Prima." }], reason: "r", actor });
    await expect(db.legalActVersion.update({ where: { id: corr.versionId }, data: { correctionReason: "rewritten" } })).rejects.toThrow(/immutable/);
  });
});

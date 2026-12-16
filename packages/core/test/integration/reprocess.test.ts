import type { Db, Prisma } from "@lege/db";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { DERIVATION_VERSION } from "../../src/derive/derive.js";
import { countOutdatedDerivations, createReprocessJob, reprocessDerivations } from "../../src/derive/reprocess.js";
import { sha256 } from "../../src/hash.js";
import { createImportJob, runSearchImport } from "../../src/ingest/import-runner.js";
import { syntheticAct, syntheticSearchResponse, type SyntheticLegi } from "../helpers.js";
import { resetDb, ScriptedAuthoritativeProvider, testDb } from "./db.js";

const db: Db = testDb();

afterAll(async () => {
  await db.$disconnect();
});

beforeEach(async () => {
  await resetDb(db);
});

/** SYNTHETIC: two articles with the same number, which the parser flags as an ERROR. */
const DUPLICATE_ARTICLE_TEXT =
  " LEGE nr. 7 din 2 martie 2020 privind un act de TEST sintetic \n + \n Articolul 1   Prima prevedere de test. \n + \n Articolul 1   Repetiție de test. ";

async function ingest(records: SyntheticLegi[]) {
  const provider = new ScriptedAuthoritativeProvider(() => syntheticSearchResponse(records));
  const query = { title: "test" };
  const jobId = await createImportJob(db, provider, { kind: "TARGETED", params: { query } as unknown as Prisma.InputJsonValue, triggeredBy: "test" });
  await runSearchImport({ db, provider, importJobId: jobId, query, maxPages: 1 });
  const source = await db.legislativeSource.findUniqueOrThrow({ where: { code: provider.code } });
  return source;
}

async function reprocess(sourceId: string, opts: { dryRun?: boolean; legalActIds?: string[] } = {}) {
  const importJobId = await createReprocessJob(db, { sourceId, params: opts, triggeredBy: "test" });
  return reprocessDerivations({ db, sourceId, importJobId, ...opts });
}

/**
 * Makes a version look like it was derived by an older parser: a parserVersion 1
 * derivation becomes current, with whatever articles and issues the test gives.
 */
async function installLegacyDerivation(
  versionId: string,
  opts: {
    articles?: Array<{ key: string; content: string }>;
    issues?: Array<{ ruleCode: string; severity: "INFO" | "WARNING" | "ERROR" }>;
    copyFrom?: string;
    outputHash?: string;
  } = {},
): Promise<string> {
  const version = await db.legalActVersion.findUniqueOrThrow({ where: { id: versionId } });
  const legacy = await db.derivation.create({
    data: {
      legalActVersionId: versionId,
      parserVersion: 1,
      checkedParserVersion: 1,
      outputHash: opts.outputHash ?? "0".repeat(64),
      origin: "migration",
    },
  });
  if (opts.copyFrom) {
    const avs = await db.articleVersion.findMany({ where: { derivationId: opts.copyFrom } });
    await db.articleVersion.createMany({
      data: avs.map(({ id: _id, createdAt: _c, ...av }) => ({ ...av, derivationId: legacy.id, paragraphs: av.paragraphs as Prisma.InputJsonValue })),
    });
  }
  for (const [i, a] of (opts.articles ?? []).entries()) {
    const article = await db.article.upsert({
      where: { legalActId_articleKey: { legalActId: version.legalActId, articleKey: a.key } },
      create: { legalActId: version.legalActId, articleKey: a.key, ordinal: i },
      update: {},
    });
    await db.articleVersion.create({
      data: {
        articleId: article.id,
        legalActVersionId: versionId,
        derivationId: legacy.id,
        heading: `Articolul ${a.key}`,
        content: a.content,
        contentHash: sha256(a.content),
        paragraphs: [],
        position: i,
      },
    });
  }
  for (const issue of opts.issues ?? []) {
    await db.validationError.create({
      data: { legalActId: version.legalActId, legalActVersionId: versionId, derivationId: legacy.id, ruleCode: issue.ruleCode, severity: issue.severity, message: "legacy" },
    });
  }
  await db.legalActVersion.update({ where: { id: versionId }, data: { currentDerivationId: legacy.id } });
  return legacy.id;
}

async function onlyAct() {
  const [act] = await db.legalAct.findMany({ include: { currentVersion: true } });
  return act!;
}

async function articleKeys(derivationId: string) {
  const avs = await db.articleVersion.findMany({ where: { derivationId }, orderBy: { position: "asc" }, include: { article: true } });
  return avs.map((a) => a.article.articleKey);
}

describe("ingestion writes derivations", () => {
  it("records the parser version, and links articles and issues to the derivation", async () => {
    await ingest([syntheticAct(1001)]);
    const act = await onlyAct();
    const d = await db.derivation.findUniqueOrThrow({ where: { id: act.currentVersion!.currentDerivationId! } });
    expect(d).toMatchObject({ parserVersion: DERIVATION_VERSION, checkedParserVersion: DERIVATION_VERSION, origin: "ingest", supersededAt: null });
    expect(d.outputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(await articleKeys(d.id)).toEqual(["1", "2"]);
    const issues = await db.validationError.findMany({ where: { legalActVersionId: act.currentVersionId! } });
    expect(issues.every((i) => i.derivationId === d.id)).toBe(true);
    expect(await countOutdatedDerivations(db, act.sourceId)).toBe(0);
  });
});

describe("reprocessDerivations", () => {
  it("rebuilds an outdated derivation from the stored raw record and keeps the old one", async () => {
    const source = await ingest([syntheticAct(1001)]);
    const before = await onlyAct();
    const ingestDerivation = before.currentVersion!.currentDerivationId!;
    const legacy = await installLegacyDerivation(before.currentVersionId!, {
      articles: [{ key: "1", content: "old parser reading" }, { key: "9", content: "article the old parser invented" }],
      issues: [{ ruleCode: "STRUCTURE_ARTICLE_GAP", severity: "INFO" }],
    });
    await db.legalAct.update({ where: { id: before.id }, data: { title: "title the old parser produced", actYear: 1999 } });
    const rawCount = await db.rawSourceDocument.count();

    const summary = await reprocess(source.id);
    expect(summary).toMatchObject({ status: "SUCCEEDED", examined: 1, rederived: 1, withVisibleChanges: 1, confirmed: 0, mismatches: 0, remaining: 0 });

    const after = await onlyAct();
    const version = after.currentVersion!;
    const rebuilt = await db.derivation.findUniqueOrThrow({ where: { id: version.currentDerivationId! } });
    expect(rebuilt).toMatchObject({ parserVersion: DERIVATION_VERSION, origin: "reprocess", importJobId: summary.importJobId });
    expect(await articleKeys(rebuilt.id)).toEqual(await articleKeys(ingestDerivation));
    expect(rebuilt.changes).toMatchObject({ addedArticles: ["2"], removedArticles: ["9"], changedArticles: ["1"], issuesRemoved: ["STRUCTURE_ARTICLE_GAP"] });

    // The act row follows the new reading; identity and text do not move.
    expect(after.title).toBe(before.title);
    expect(after.actYear).toBe(2020);
    expect(after.slug).toBe(before.slug);
    expect(after.currentVersionId).toBe(before.currentVersionId);
    expect(version.contentHash).toBe(before.currentVersion!.contentHash);
    expect(await db.rawSourceDocument.count()).toBe(rawCount);

    // The old reading stays, marked superseded, with its issues resolved.
    const old = await db.derivation.findUniqueOrThrow({ where: { id: legacy } });
    expect(old.supersededAt).not.toBeNull();
    expect(await articleKeys(legacy)).toEqual(["1", "9"]);
    expect(await db.validationError.count({ where: { derivationId: legacy, resolvedAt: null } })).toBe(0);

    const logs = await db.syncLog.findMany({ where: { importJobId: summary.importJobId }, orderBy: { createdAt: "asc" } });
    expect(logs.map((l) => l.event)).toEqual(["reprocess.started", "reprocess.changed", "reprocess.finished"]);
    const job = await db.importJob.findUniqueOrThrow({ where: { id: summary.importJobId } });
    expect(job).toMatchObject({ kind: "REPROCESS", status: "SUCCEEDED", recordsSeen: 1, derivationsCreated: 1 });
  });

  it("is idempotent: a second run has nothing to do", async () => {
    const source = await ingest([syntheticAct(1001)]);
    await installLegacyDerivation((await onlyAct()).currentVersionId!, { articles: [{ key: "1", content: "x" }] });
    await reprocess(source.id);
    const derivations = await db.derivation.count();

    const second = await reprocess(source.id);
    expect(second).toMatchObject({ examined: 0, rederived: 0, remaining: 0 });
    expect(await db.derivation.count()).toBe(derivations);
  });

  it("confirms an identical output instead of storing a duplicate", async () => {
    const source = await ingest([syntheticAct(1001)]);
    const act = await onlyAct();
    const current = await db.derivation.findUniqueOrThrow({ where: { id: act.currentVersion!.currentDerivationId! } });
    const legacy = await installLegacyDerivation(act.currentVersionId!, { copyFrom: current.id, outputHash: current.outputHash });
    const articleVersions = await db.articleVersion.count();

    const summary = await reprocess(source.id);
    expect(summary).toMatchObject({ examined: 1, confirmed: 1, rederived: 0 });
    expect(await db.articleVersion.count()).toBe(articleVersions);
    const after = await db.derivation.findUniqueOrThrow({ where: { id: legacy } });
    expect(after).toMatchObject({ parserVersion: 1, checkedParserVersion: DERIVATION_VERSION, supersededAt: null });
    expect((await onlyAct()).currentVersion!.currentDerivationId).toBe(legacy);
  });

  it("lifts a status the old parser got wrong and resolves its review task", async () => {
    const source = await ingest([syntheticAct(1001)]);
    const act = await onlyAct();
    await installLegacyDerivation(act.currentVersionId!, { articles: [{ key: "1", content: "x" }], issues: [{ ruleCode: "STRUCTURE_DUPLICATE_ARTICLE", severity: "ERROR" }] });
    await db.legalActVersion.update({ where: { id: act.currentVersionId! }, data: { validationStatus: "FAILED_VALIDATION" } });
    await db.legalAct.update({ where: { id: act.id }, data: { validationStatus: "FAILED_VALIDATION", isIndexable: false } });
    const task = await db.reviewTask.create({ data: { kind: "VALIDATION_FAILED", legalActId: act.id, payload: { versionId: act.currentVersionId } } });

    await reprocess(source.id);

    const after = await onlyAct();
    expect(after).toMatchObject({ validationStatus: "VERIFIED", isIndexable: true });
    expect(after.currentVersion!.validationStatus).toBe("VERIFIED");
    const resolved = await db.reviewTask.findUniqueOrThrow({ where: { id: task.id } });
    expect(resolved.status).toBe("RESOLVED");
    expect(resolved.resolution).toMatch(/after reprocessing with parser version/);
  });

  it("blocks a version the old parser passed, and opens one review task", async () => {
    const source = await ingest([syntheticAct(1007, { Text: DUPLICATE_ARTICLE_TEXT, Numar: "7" })]);
    const act = await onlyAct();
    expect(act.validationStatus).toBe("FAILED_VALIDATION");
    await installLegacyDerivation(act.currentVersionId!, { articles: [{ key: "1", content: "x" }] });
    await db.legalActVersion.update({ where: { id: act.currentVersionId! }, data: { validationStatus: "VERIFIED" } });
    await db.legalAct.update({ where: { id: act.id }, data: { validationStatus: "VERIFIED", isIndexable: true } });
    await db.reviewTask.deleteMany({});

    await reprocess(source.id);

    expect(await onlyAct()).toMatchObject({ validationStatus: "FAILED_VALIDATION", isIndexable: false });
    const tasks = await db.reviewTask.findMany({ where: { kind: "VALIDATION_FAILED" } });
    expect(tasks).toHaveLength(1);
    expect(tasks[0]!.payload).toMatchObject({ versionId: act.currentVersionId, origin: "reprocess", issues: ["STRUCTURE_DUPLICATE_ARTICLE"] });
  });

  it("leaves source-level states (conflict, staleness) alone but still drops indexability on failure", async () => {
    const source = await ingest([syntheticAct(1007, { Text: DUPLICATE_ARTICLE_TEXT, Numar: "7" })]);
    const act = await onlyAct();
    await installLegacyDerivation(act.currentVersionId!);
    await db.legalAct.update({ where: { id: act.id }, data: { validationStatus: "POTENTIALLY_OUTDATED", isIndexable: true } });

    await reprocess(source.id);

    expect(await onlyAct()).toMatchObject({ validationStatus: "POTENTIALLY_OUTDATED", isIndexable: false });
  });

  it("never rewrites source text: a text that now normalizes differently is a mismatch for review", async () => {
    const source = await ingest([syntheticAct(1001)]);
    const act = await onlyAct();
    // A version whose stored text no longer matches what its raw record normalizes to,
    // as happens when normalization rules change.
    const drifted = await db.legalActVersion.create({
      data: {
        legalActId: act.id,
        sequence: 2,
        kind: "ORIGINAL",
        originalContent: "older normalization",
        normalizedContent: "older normalization",
        contentHash: sha256("older normalization"),
        originalContentHash: sha256("older normalization"),
        title: act.title,
        rawSourceDocumentId: act.currentVersion!.rawSourceDocumentId,
        fetchedAt: new Date(),
      },
    });
    await installLegacyDerivation(drifted.id);
    const derivations = await db.derivation.count();

    const summary = await reprocess(source.id);
    expect(summary).toMatchObject({ status: "PARTIAL", examined: 1, mismatches: 1, rederived: 0, remaining: 1 });
    expect(await db.derivation.count()).toBe(derivations);
    const task = await db.reviewTask.findFirstOrThrow({ where: { kind: "DERIVATION_MISMATCH" } });
    expect(task.payload).toMatchObject({ versionId: drifted.id, mismatches: { contentHash: { stored: sha256("older normalization") } } });

    // Re-running does not open a second task.
    await reprocess(source.id);
    expect(await db.reviewTask.count({ where: { kind: "DERIVATION_MISMATCH" } })).toBe(1);
  });

  it("keeps the slug; a different derived slug becomes a review task", async () => {
    const source = await ingest([syntheticAct(1001)]);
    const act = await onlyAct();
    await installLegacyDerivation(act.currentVersionId!);
    await db.legalAct.update({ where: { id: act.id }, data: { slug: "legea-old-parser-slug" } });

    await reprocess(source.id);

    expect((await onlyAct()).slug).toBe("legea-old-parser-slug");
    const task = await db.reviewTask.findFirstOrThrow({ where: { kind: "DERIVATION_MISMATCH" } });
    expect(task.payload).toMatchObject({ mismatches: { slug: { stored: "legea-old-parser-slug", derived: "legea-1-2020" } } });
  });

  it("dry run reports differences and writes nothing but its job record", async () => {
    const source = await ingest([syntheticAct(1001)]);
    const act = await onlyAct();
    const legacy = await installLegacyDerivation(act.currentVersionId!, { articles: [{ key: "1", content: "x" }] });
    const [derivations, articleVersions] = [await db.derivation.count(), await db.articleVersion.count()];

    const summary = await reprocess(source.id, { dryRun: true });
    expect(summary).toMatchObject({ dryRun: true, examined: 1, rederived: 1, withVisibleChanges: 1, remaining: 0 });
    expect(await db.derivation.count()).toBe(derivations);
    expect(await db.articleVersion.count()).toBe(articleVersions);
    expect((await onlyAct()).currentVersion!.currentDerivationId).toBe(legacy);
    expect(await db.syncLog.count({ where: { importJobId: summary.importJobId, event: "reprocess.would_change" } })).toBe(1);
    expect(await db.importJob.findUniqueOrThrow({ where: { id: summary.importJobId } })).toMatchObject({ derivationsCreated: 0 });
  });

  it("only touches the acts it is given", async () => {
    const source = await ingest([syntheticAct(1001), syntheticAct(1002)]);
    const acts = await db.legalAct.findMany({ orderBy: { sourceIdentifier: "asc" } });
    for (const a of acts) await installLegacyDerivation(a.currentVersionId!);

    const summary = await reprocess(source.id, { legalActIds: [acts[0]!.id] });
    expect(summary).toMatchObject({ examined: 1, rederived: 1, remaining: 0 });
    expect(await countOutdatedDerivations(db, source.id)).toBe(1);
  });
});

describe("database-level derivation integrity", () => {
  it("rejects rewriting or deleting a derivation, and lowering its checked version", async () => {
    await ingest([syntheticAct(1001)]);
    const id = (await onlyAct()).currentVersion!.currentDerivationId!;
    await expect(db.derivation.update({ where: { id }, data: { outputHash: "f".repeat(64) } })).rejects.toThrow(/immutable/);
    await expect(db.derivation.update({ where: { id }, data: { checkedParserVersion: 1, parserVersion: DERIVATION_VERSION } })).rejects.toThrow();
    await expect(db.$executeRaw`UPDATE "Derivation" SET "checkedParserVersion" = ${DERIVATION_VERSION - 1} WHERE id = ${id}::uuid`).rejects.toThrow();
    await expect(db.$executeRaw`DELETE FROM "Derivation" WHERE id = ${id}::uuid`).rejects.toThrow(/append-only/);
  });

  it("rejects pointing a version at another version's derivation, or articles at the wrong derivation", async () => {
    await ingest([syntheticAct(1001), syntheticAct(1002)]);
    const [a, b] = await db.legalAct.findMany({ orderBy: { sourceIdentifier: "asc" }, include: { currentVersion: true } });
    await expect(
      db.legalActVersion.update({ where: { id: a!.currentVersionId! }, data: { currentDerivationId: b!.currentVersion!.currentDerivationId } }),
    ).rejects.toThrow(/another version/);

    const article = await db.article.findFirstOrThrow({ where: { legalActId: a!.id } });
    await expect(
      db.articleVersion.create({
        data: {
          articleId: article.id,
          legalActVersionId: a!.currentVersionId!,
          derivationId: b!.currentVersion!.currentDerivationId!,
          heading: "Articolul 1",
          content: "x",
          contentHash: sha256("x"),
          paragraphs: [],
          position: 0,
        },
      }),
    ).rejects.toThrow(/different version/);
  });
});

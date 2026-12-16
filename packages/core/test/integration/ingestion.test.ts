import type { Db, Prisma } from "@lege/db";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { SourceAccessDeniedError, SourceUnavailableError } from "../../src/http/errors.js";
import { createImportJob, markStaleActs, runSearchImport } from "../../src/ingest/import-runner.js";
import { FixtureSoapProvider } from "../../src/providers/fixture/fixture-provider.js";
import type { LegislativeProvider, SearchQuery } from "../../src/providers/types.js";
import { realSearchFixture, syntheticAct, syntheticSearchResponse } from "../helpers.js";
import { resetDb, ScriptedAuthoritativeProvider, testDb } from "./db.js";

const db: Db = testDb();

afterAll(async () => {
  await db.$disconnect();
});

beforeEach(async () => {
  await resetDb(db);
});

async function runImport(provider: LegislativeProvider, query: SearchQuery = { number: 190, year: 2018 }, opts: { maxPages?: number; resume?: boolean } = {}) {
  const jobId = await createImportJob(db, provider, { kind: "TARGETED", params: { query } as unknown as Prisma.InputJsonValue, triggeredBy: "test" });
  const summary = await runSearchImport({ db, provider, importJobId: jobId, query, maxPages: opts.maxPages ?? 5, resume: opts.resume ?? false });
  return { jobId, summary };
}

function realFixtureProvider() {
  return new FixtureSoapProvider("fixture:ro-eli-mcp", "ro-eli-mcp captured response", [{ body: realSearchFixture() }]);
}

async function counts() {
  const [acts, versions, articles, articleVersions, raw] = await Promise.all([
    db.legalAct.count(),
    db.legalActVersion.count(),
    db.article.count(),
    db.articleVersion.count(),
    db.rawSourceDocument.count(),
  ]);
  return { acts, versions, articles, articleVersions, raw };
}

describe("import of the captured real response", () => {
  it("stores raw payloads, normalized acts, versions and articles", async () => {
    const { summary } = await runImport(realFixtureProvider());
    expect(summary).toMatchObject({ status: "SUCCEEDED", actsCreated: 3, versionsCreated: 3, recordsFailed: 0, reachedPageLimit: false });

    // 1 search page + 3 act records, kept separately from normalized data.
    expect(await db.rawSourceDocument.count({ where: { kind: "SEARCH_RESPONSE" } })).toBe(1);
    expect(await db.rawSourceDocument.count({ where: { kind: "ACT_RECORD", parseStatus: "PARSED" } })).toBe(3);

    const acts = await db.legalAct.findMany({ orderBy: { sourceIdentifier: "asc" }, include: { currentVersion: true, publication: true } });
    // Same number and year, three different acts.
    expect(acts.map((a) => [a.actType, a.actNumber, a.actYear, a.slug])).toEqual([
      ["DECRET", "190", 2018, "decretul-190-2018"],
      ["ORDIN", "190", 2018, "ordinul-190-2018"],
      ["HOTARARE_GUVERN", "190", 2018, "hg-190-2018"],
    ]);
    const decret = acts[0]!;
    expect(decret.issuingAuthority).toBe("Președintele României");
    expect(decret.publication).toMatchObject({ name: "Monitorul Oficial", number: "104" });
    expect(decret.publicationDate?.toISOString()).toBe("2018-02-02T00:00:00.000Z");
    expect(decret.actDate?.toISOString()).toBe("2018-02-01T00:00:00.000Z");
    expect(decret.entryIntoForceDateSource).toBe("source:DataVigoare");
    expect(decret.entryIntoForceDate?.toISOString()).toBe("2018-02-02T00:00:00.000Z");
    expect(decret.currentVersion!.validFrom?.toISOString()).toBe("2018-02-02T00:00:00.000Z");
    // Non-authoritative source: never verified, never indexable.
    expect(acts.every((a) => a.validationStatus === "PENDING" && !a.isIndexable)).toBe(true);
    expect(decret.currentVersion).toMatchObject({ sequence: 1, kind: "ORIGINAL" });
    expect(decret.currentVersion!.contentHash).toMatch(/^[0-9a-f]{64}$/);

    const ordinArticles = await db.articleVersion.findMany({
      where: { legalActVersionId: acts[1]!.currentVersionId! },
      orderBy: { position: "asc" },
      include: { article: true },
    });
    expect(ordinArticles.map((a) => a.article.articleKey)).toEqual(["1", "2", "3"]);
    expect((ordinArticles[1]!.paragraphs as unknown[]).length).toBe(3);

    // Encoding loss in the source is recorded, not hidden.
    expect(await db.validationError.count({ where: { ruleCode: "SOURCE_ENCODING_LOSS" } })).toBe(2);
  });

  it("is idempotent: a second identical import creates nothing new", async () => {
    await runImport(realFixtureProvider());
    const before = await counts();
    const firstFetch = (await db.legalAct.findFirstOrThrow({ where: { sourceIdentifier: "197400" } })).lastFetchedAt!;

    const { summary } = await runImport(realFixtureProvider());
    expect(summary).toMatchObject({ actsCreated: 0, versionsCreated: 0, unchanged: 3 });
    expect(await counts()).toEqual(before);
    const after = await db.legalAct.findFirstOrThrow({ where: { sourceIdentifier: "197400" } });
    expect(after.lastFetchedAt!.getTime()).toBeGreaterThanOrEqual(firstFetch.getTime());
  });
});

describe("dates for republished texts", () => {
  it("does not treat a republication's DataVigoare as the act's entry into force", async () => {
    const titlu = " LEGE nr. 101 din 2 martie 2020 (*republicată*) privind un act de TEST sintetic EMITENT Parlamentul PUBLICAT ÎN Monitorul Oficial nr. 500 din 10 iunie 2022";
    const body = syntheticSearchResponse([syntheticAct(101, { Titlu: titlu, DataVigoare: "2022-06-10" })]);
    await runImport(new FixtureSoapProvider("fixture:republished", "republished", [{ body }]), { number: 101 });
    const act = await db.legalAct.findFirstOrThrow({ include: { currentVersion: true } });
    expect(act.currentVersion!.kind).toBe("REPUBLICATION");
    expect(act.entryIntoForceDate).toBeNull();
    expect(act.currentVersion!.validFrom?.toISOString()).toBe("2022-06-10T00:00:00.000Z");
  });
});

describe("change detection and versioning", () => {
  const original = () => syntheticSearchResponse([syntheticAct(5001)]);
  const amended = () =>
    syntheticSearchResponse([
      syntheticAct(5001, {
        Text:
          " LEGE nr. 1 din 2 martie 2020 privind un act de TEST sintetic \n + \n Articolul 1   Prima prevedere de test, modificată.  \n + \n Articolul 2   (1)   Primul alineat de test.    (2)   Al doilea alineat de test. ",
      }),
    ]);
  const truncated = () => syntheticSearchResponse([syntheticAct(5001, { Text: " Articolul 1   Pr" })]);

  it("creates a new version for changed text and preserves the old one", async () => {
    let call = 0;
    const provider = new ScriptedAuthoritativeProvider(() => (++call === 1 ? original() : amended()));
    await runImport(provider, { number: 1 });
    const v1 = await db.legalAct.findFirstOrThrow({ include: { currentVersion: true } });
    expect(v1.validationStatus).toBe("VERIFIED");
    expect(v1.isIndexable).toBe(true);

    const { summary } = await runImport(provider, { number: 1 });
    expect(summary.versionsCreated).toBe(1);

    const act = await db.legalAct.findFirstOrThrow({ include: { versions: { orderBy: { sequence: "asc" } } } });
    expect(act.versions.map((v) => v.sequence)).toEqual([1, 2]);
    expect(act.currentVersionId).toBe(act.versions[1]!.id);
    expect(act.versions[0]!.supersededAt).not.toBeNull();
    expect(act.versions[0]!.normalizedContent).toBe(v1.currentVersion!.normalizedContent);
    expect(act.versions[1]!.normalizedContent).toContain("modificată");
    // Article 1 changed, article 2 did not; both versions keep their own article rows.
    expect(await db.articleVersion.count()).toBe(4);
    expect(await db.article.count()).toBe(2);
  });

  it("keeps the verified version current when the new text looks truncated", async () => {
    let call = 0;
    const provider = new ScriptedAuthoritativeProvider(() => (++call === 1 ? original() : truncated()));
    await runImport(provider, { number: 1 });
    const v1 = await db.legalAct.findFirstOrThrow();

    await runImport(provider, { number: 1 });
    const act = await db.legalAct.findFirstOrThrow({ include: { versions: true } });
    expect(act.versions).toHaveLength(2);
    expect(act.currentVersionId).toBe(v1.currentVersionId);
    expect(act.validationStatus).toBe("REQUIRES_REVIEW");
    const pending = act.versions.find((v) => v.sequence === 2)!;
    expect(pending.validationStatus).toBe("REQUIRES_REVIEW");
    expect(pending.supersededAt).toBeNull();
    const task = await db.reviewTask.findFirstOrThrow({ where: { kind: "CONTENT_CHANGED" } });
    expect(task.payload).toMatchObject({ becameCurrent: false, newVersionId: pending.id });

    // Seeing the same truncated text again does not pile up versions or tasks.
    await runImport(provider, { number: 1 });
    expect(await db.legalActVersion.count()).toBe(2);
    expect(await db.reviewTask.count({ where: { kind: "CONTENT_CHANGED" } })).toBe(1);
  });

  it("flags a source that returns a previously superseded text", async () => {
    const script = [original, amended, original];
    let call = 0;
    const provider = new ScriptedAuthoritativeProvider(() => script[call++]!());
    await runImport(provider, { number: 1 });
    await runImport(provider, { number: 1 });
    const { summary } = await runImport(provider, { number: 1 });
    expect(summary.conflicts).toBe(1);
    const act = await db.legalAct.findFirstOrThrow();
    expect(act.validationStatus).toBe("CONFLICTING_SOURCES");
    expect(act.isIndexable).toBe(false);
    expect(await db.legalActVersion.count()).toBe(2);
    expect(await db.reviewTask.count({ where: { kind: "CONFLICTING_SOURCES" } })).toBe(1);
  });
});

describe("failure handling", () => {
  it("records unparseable records instead of dropping them", async () => {
    const body = syntheticSearchResponse([syntheticAct(7001), syntheticAct(7002, { LinkHtml: null })]);
    const provider = new FixtureSoapProvider("fixture:partial", "partial", [{ body }]);
    const { summary, jobId } = await runImport(provider, { number: 1 });
    expect(summary).toMatchObject({ status: "PARTIAL", actsCreated: 1, recordsFailed: 1 });

    const failedRaw = await db.rawSourceDocument.findFirstOrThrow({ where: { parseStatus: "FAILED" } });
    expect(failedRaw.body).toContain("<a:Legi>");
    expect(await db.validationError.count({ where: { ruleCode: "PARSE_RECORD_FAILED", rawSourceDocumentId: failedRaw.id } })).toBe(1);
    expect(await db.reviewTask.count({ where: { kind: "PARSE_FAILURE" } })).toBe(1);
    expect((await db.importJob.findUniqueOrThrow({ where: { id: jobId } })).status).toBe("PARTIAL");
  });

  it("resolves an earlier failure when the same raw record later ingests cleanly", async () => {
    const body = syntheticSearchResponse([syntheticAct(7101)]);
    const provider = new FixtureSoapProvider("fixture:retry", "retry", [{ body }]);
    await runImport(provider, { number: 2 });
    // Put the stored record back into the state a failed ingest leaves behind.
    const raw = await db.rawSourceDocument.findFirstOrThrow({ where: { kind: "ACT_RECORD" } });
    await db.rawSourceDocument.update({ where: { id: raw.id }, data: { parseStatus: "FAILED", parseError: "simulated" } });
    await db.validationError.create({ data: { rawSourceDocumentId: raw.id, ruleCode: "INGEST_FAILED", severity: "ERROR", message: "simulated" } });
    await db.reviewTask.create({ data: { kind: "PARSE_FAILURE", payload: { rawSourceDocumentId: raw.id, reason: "simulated" } } });

    await runImport(provider, { number: 2 });
    expect((await db.rawSourceDocument.findUniqueOrThrow({ where: { id: raw.id } })).parseStatus).toBe("PARSED");
    expect(await db.validationError.count({ where: { rawSourceDocumentId: raw.id, ruleCode: "INGEST_FAILED", resolvedAt: null } })).toBe(0);
    expect((await db.reviewTask.findFirstOrThrow({ where: { kind: "PARSE_FAILURE" } })).status).toBe("RESOLVED");
  });

  it("records a source outage, keeps existing data, and marks the source", async () => {
    let call = 0;
    const provider = new ScriptedAuthoritativeProvider(() =>
      ++call === 1 ? syntheticSearchResponse([syntheticAct(8001)]) : new SourceAccessDeniedError("HTTP 403", 403),
    );
    await runImport(provider, { number: 1 });
    const before = await counts();

    const jobId = await createImportJob(db, provider, { kind: "INCREMENTAL", params: {}, triggeredBy: "test" });
    await expect(runSearchImport({ db, provider, importJobId: jobId, query: { number: 1 }, maxPages: 1 })).rejects.toBeInstanceOf(
      SourceAccessDeniedError,
    );
    const job = await db.importJob.findUniqueOrThrow({ where: { id: jobId } });
    expect(job).toMatchObject({ status: "FAILED", errorCode: "SOURCE_ACCESS_DENIED" });
    expect(await counts()).toEqual(before);
    const source = await db.legislativeSource.findUniqueOrThrow({ where: { code: provider.code } });
    expect(source.availability).toBe("ACCESS_DENIED");
    expect(await db.syncLog.count({ where: { importJobId: jobId, event: "import.failed" } })).toBe(1);
  });

  it("stores the raw body of a response whose format changed", async () => {
    const changed =
      '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><SearchV2Response/></s:Body></s:Envelope>';
    const provider = new ScriptedAuthoritativeProvider(() => changed);
    await expect(runImport(provider, { number: 1 })).rejects.toThrow(/Missing SearchResponse/);
    const raw = await db.rawSourceDocument.findFirstOrThrow();
    expect(raw).toMatchObject({ parseStatus: "FAILED", body: changed });
    expect(raw.parseError).toMatch(/SOURCE_FORMAT_CHANGED/);
    expect(await db.importJob.findFirstOrThrow()).toMatchObject({ status: "FAILED", errorCode: "SOURCE_FORMAT_CHANGED" });
  });

  it("resumes from the checkpoint after a failed page", async () => {
    const full = (start: number) => syntheticSearchResponse(Array.from({ length: 10 }, (_, i) => syntheticAct(start + i)));
    let failPage2 = true;
    const provider = new ScriptedAuthoritativeProvider((_q, page) => {
      if (page === 1) return full(9000);
      if (page === 2 && failPage2) return new SourceUnavailableError("HTTP 503", 503);
      if (page === 2) return full(9100);
      return syntheticSearchResponse([syntheticAct(9200)]);
    });
    await expect(runImport(provider, { year: 2020 })).rejects.toBeInstanceOf(SourceUnavailableError);
    expect(await db.legalAct.count()).toBe(10);

    failPage2 = false;
    provider.calls = [];
    const { summary } = await runImport(provider, { year: 2020 }, { resume: true });
    expect(provider.calls.map((c) => c.page)).toEqual([2, 3]);
    expect(summary).toMatchObject({ firstPage: 2, lastPage: 3, actsCreated: 11 });
    expect(await db.legalAct.count()).toBe(21);
    const cp = await db.syncCheckpoint.findFirstOrThrow();
    expect(cp.completed).toBe(true);
  });

  it("stops at the page limit and says so", async () => {
    const provider = new ScriptedAuthoritativeProvider((_q, page) =>
      syntheticSearchResponse(Array.from({ length: 10 }, (_, i) => syntheticAct(page * 100 + i))),
    );
    const { summary } = await runImport(provider, { year: 2021 }, { maxPages: 2 });
    expect(summary).toMatchObject({ pagesFetched: 2, reachedPageLimit: true });
    expect((await db.syncCheckpoint.findFirstOrThrow()).completed).toBe(false);
  });
});

describe("database-level integrity", () => {
  it("rejects edits and deletes of version text and raw payloads", async () => {
    await runImport(realFixtureProvider());
    const v = await db.legalActVersion.findFirstOrThrow();
    await expect(db.legalActVersion.update({ where: { id: v.id }, data: { normalizedContent: "rewritten" } })).rejects.toThrow(
      /immutable/,
    );
    await expect(db.legalActVersion.delete({ where: { id: v.id } })).rejects.toThrow(/append-only/);
    const raw = await db.rawSourceDocument.findFirstOrThrow();
    await expect(db.rawSourceDocument.update({ where: { id: raw.id }, data: { body: "x" } })).rejects.toThrow(/immutable/);
    // Bookkeeping columns stay writable.
    await db.legalActVersion.update({ where: { id: v.id }, data: { validationStatus: "REQUIRES_REVIEW" } });
  });

  it("flags acts not re-verified in time as potentially outdated, and clears it on re-check", async () => {
    const provider = new ScriptedAuthoritativeProvider(() => syntheticSearchResponse([syntheticAct(6001)]));
    await runImport(provider, { number: 1 });
    const flagged = await markStaleActs(db, { olderThan: new Date(Date.now() + 60_000) });
    expect(flagged).toBe(1);
    expect((await db.legalAct.findFirstOrThrow()).validationStatus).toBe("POTENTIALLY_OUTDATED");

    await runImport(provider, { number: 1 });
    expect((await db.legalAct.findFirstOrThrow()).validationStatus).toBe("VERIFIED");
  });
});

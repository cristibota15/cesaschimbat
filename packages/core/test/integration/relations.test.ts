import type { Db, Prisma } from "@lege/db";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createImportJob, runSearchImport } from "../../src/ingest/import-runner.js";
import { findTextRecord } from "../../src/relations/text-record.js";
import { rebuildTitleRelationships } from "../../src/relations/title-hints.js";
import { syntheticAct, syntheticSearchResponse, type SyntheticLegi } from "../helpers.js";
import { resetDb, ScriptedAuthoritativeProvider, testDb } from "./db.js";

const db: Db = testDb();
afterAll(async () => db.$disconnect());
beforeEach(async () => resetDb(db));

async function ingest(records: SyntheticLegi[]) {
  const provider = new ScriptedAuthoritativeProvider(() => syntheticSearchResponse(records));
  const query = { title: "test" };
  const jobId = await createImportJob(db, provider, { kind: "TARGETED", params: { query } as unknown as Prisma.InputJsonValue, triggeredBy: "test" });
  return runSearchImport({ db, provider, importJobId: jobId, query, maxPages: 1 });
}

/** SYNTHETIC: act 1012 amends act 1001 (number 1 of 2020). */
const amending = syntheticAct(1012, {
  Titlu: " LEGE nr. 12 din 2 martie 2020 pentru modificarea Legii nr. 1/2020 privind un act de TEST sintetic   EMITENT   Parlamentul   PUBLICAT ÎN \n Monitorul Oficial nr. 180 din 05 martie 2020 ",
});

describe("title relationship hints", () => {
  it("are stored on ingest as TEXT_PARSER hints and linked once the target arrives", async () => {
    await ingest([amending]);
    const [rel] = await db.legislativeRelationship.findMany();
    expect(rel).toMatchObject({ kind: "AMENDS", detectedBy: "TEXT_PARSER", referenceText: "Legii nr. 1/2020", toActId: null });
    expect(rel!.confidence).toBeLessThan(1);

    await ingest([syntheticAct(1001)]);
    const target = await db.legalAct.findFirstOrThrow({ where: { actNumber: "1" } });
    expect((await db.legislativeRelationship.findFirstOrThrow()).toActId).toBe(target.id);

    // Re-ingesting the same text keeps one hint, and a rebuild is idempotent.
    await ingest([amending]);
    expect(await db.legislativeRelationship.count()).toBe(1);
    expect(await rebuildTitleRelationships(db)).toMatchObject({ hints: 1 });
    expect(await db.legislativeRelationship.findFirstOrThrow()).toMatchObject({ toActId: target.id });
  });

  it("never replaces a manually entered relationship", async () => {
    await ingest([amending]);
    const from = await db.legalAct.findFirstOrThrow();
    await db.legislativeRelationship.deleteMany();
    await db.legislativeRelationship.create({ data: { fromActId: from.id, kind: "AMENDS", referenceText: "Legii nr. 1/2020", detectedBy: "MANUAL", confidence: 1 } });
    await rebuildTitleRelationships(db);
    expect(await db.legislativeRelationship.findMany({ select: { detectedBy: true, confidence: true } })).toEqual([{ detectedBy: "MANUAL", confidence: 1 }]);
  });
});

/**
 * SYNTHETIC joint order, modelled on ORDIN 772/966/123 of 2026: the text is
 * published once, under the first ministry's number; the other records hold
 * the header and end with a pointer to it.
 */
function jointOrder(id: number, number: string, day: string, text: string): SyntheticLegi {
  return syntheticAct(id, {
    TipAct: "ORDIN",
    Numar: number,
    Emitent: "Ministerul de TEST",
    Titlu: ` ORDIN nr. ${number} din ${day} pentru un act de TEST sintetic   EMITENT   Ministerul de TEST   PUBLICAT ÎN \n Monitorul Oficial nr. 680 din 17 august 2026 `,
    DataVigoare: "2026-08-17",
    Text: text,
  });
}
const HEADER =
  "ORDIN pentru un act de TEST sintetic EMITENT MINISTERUL A Nr. 772 din 7 iulie 2026 MINISTERUL B Nr. 966 din 30 iulie 2026 Publicat în MONITORUL OFICIAL nr. 680 din 17 august 2026";

describe("records whose text is published under another record", () => {
  it("are not stubs and resolve to the record with the text", async () => {
    await ingest([
      jointOrder(2772, "772", "7 iulie 2026", `${HEADER} ORDIN nr. 772 din 7 iulie 2026 \n + \n Articolul 1 Prevedere de test. \n + \n Articolul 2 Altă prevedere.`),
      jointOrder(2966, "966", "30 iulie 2026", `${HEADER} ORDIN nr. 772 din 7 iulie 2026`),
    ]);
    const pointer = await db.legalAct.findFirstOrThrow({ where: { actNumber: "966" } });
    const full = await db.legalAct.findFirstOrThrow({ where: { actNumber: "772" } });
    expect(pointer.validationStatus).toBe("VERIFIED");
    const issues = await db.validationError.findMany({ where: { legalActId: pointer.id, resolvedAt: null }, select: { ruleCode: true } });
    expect(issues.map((i) => i.ruleCode)).toContain("CONTENT_IN_OTHER_RECORD");
    expect(issues.map((i) => i.ruleCode)).not.toContain("CONTENT_STUB");

    expect(await findTextRecord(db, pointer.id)).toEqual({
      reference: "ORDIN nr. 772 din 7 iulie 2026",
      act: { slug: full.slug, title: full.title, validationStatus: full.validationStatus, sourceUrl: full.sourceUrl },
    });
    expect(await findTextRecord(db, full.id)).toBeNull();
  });

  it("names the pointer even when the record with the text is not stored yet", async () => {
    await ingest([jointOrder(2966, "966", "30 iulie 2026", `${HEADER} ORDIN nr. 772 din 7 iulie 2026`)]);
    const pointer = await db.legalAct.findFirstOrThrow();
    expect(await findTextRecord(db, pointer.id)).toEqual({ reference: "ORDIN nr. 772 din 7 iulie 2026", act: null });
  });
});

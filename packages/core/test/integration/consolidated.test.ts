import type { Db, Prisma } from "@lege/db";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { syncConsolidatedForms } from "../../src/consolidated/sync.js";
import { createImportJob, runSearchImport } from "../../src/ingest/import-runner.js";
import { DocumentPageClient } from "../../src/providers/just-ro/document-page.js";
import { ART_331_BEFORE, ART_331_NOW, page } from "../consolidated-pages.js";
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

/** SYNTHETIC records: the Codul fiscal text record and the OUG that amended it. */
function act(id: number, tip: string, numar: string, heading: string, emitent: string, issue: string): SyntheticLegi {
  return syntheticAct(id, {
    TipAct: tip,
    Numar: numar,
    Emitent: emitent,
    DataVigoare: "2026-12-11",
    Titlu: ` ${heading}   EMITENT   ${emitent}   PUBLICAT ÎN \n Monitorul Oficial nr. ${issue}   `,
    Text: ` ${heading}\n Articolul 1   Prevedere de TEST sintetic.`,
  });
}
const CODE = act(5001, "CODUL FISCAL", "0", "CODUL FISCAL din 8 septembrie 2015 ( Legea nr. 227/2015 )", "Parlamentul", "688 din 10 septembrie 2015");
const OUG52 = act(
  5052,
  "ORDONANȚĂ DE URGENȚĂ",
  "52",
  "ORDONANȚĂ DE URGENȚĂ nr. 52 din 11 decembrie 2026 pentru modificarea Legii nr. 227/2015 privind Codul fiscal",
  "Guvernul României",
  "1019 din 11 decembrie 2026",
);

/** Serves the code's page (DetaliiDocument/5001) and its earlier consolidation (315385). */
function scriptedClient(pages: Record<string, string>) {
  const requested: string[] = [];
  const fetchImpl: typeof fetch = async (input) => {
    const id = /DetaliiDocument\/(\d+)/.exec(String(input))?.[1] ?? "";
    requested.push(id);
    const body = pages[id];
    return body ? new Response(body, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }) : new Response("not found", { status: 404 });
  };
  const client = new DocumentPageClient({ userAgent: "lege-update-test/1.0", minIntervalMs: 0, maxRetries: 0, fetchImpl });
  return { client, requested };
}

const PAGES = {
  "5001": page(ART_331_NOW, ["11.12.2026", "25.10.2026:315385"], "316786"),
  "315385": page(ART_331_BEFORE, ["25.10.2026"], "315385"),
};

const changes = () =>
  db.consolidatedChange.findMany({
    orderBy: { position: "asc" },
    select: { provisionKey: true, op: true, oldStatus: true, oldText: true, byAct: { select: { actNumber: true } } },
  });

describe("consolidated forms", () => {
  it("stores the code's articles and the last change of every provision, with the text before it", async () => {
    await ingest([CODE, OUG52]);
    const { client, requested } = scriptedClient(PAGES);

    const summary = await syncConsolidatedForms({ db, client, watchKey: "codul-fiscal", maxHistoryPages: 2 });
    expect(summary.codes).toEqual([
      expect.objectContaining({ watchKey: "codul-fiscal", status: "created", asOf: "2026-12-11", articles: 1, changes: 2, pendingOldTexts: 0, historyPagesFetched: 1 }),
    ]);
    expect(requested).toEqual(["5001", "315385"]);

    const text = await db.consolidatedText.findFirstOrThrow({ where: { isCurrent: true } });
    expect(text).toMatchObject({ watchKey: "codul-fiscal", documentId: "316786", articleCount: 1, changeCount: 2 });
    expect(await changes()).toEqual([
      // Inserted in 2020, before the first listed consolidation: nothing to compare with.
      { provisionKey: "(2)|l)", op: "INSERTED", oldStatus: "NEW_PROVISION", oldText: null, byAct: null },
      {
        provisionKey: "(6)",
        op: "MODIFIED",
        oldStatus: "FOUND",
        oldText: "(6) Prevederile alin. (2) se aplică până la data de 31 decembrie 2026 inclusiv.",
        byAct: { actNumber: "52" },
      },
    ]);
    // The earlier consolidation is kept as a raw source document.
    expect(await db.rawSourceDocument.count({ where: { sourceKey: { startsWith: "consolidation:" } } })).toBe(2);
  });

  it("only records the check when the page has not changed", async () => {
    await ingest([CODE]);
    const { client, requested } = scriptedClient(PAGES);
    await syncConsolidatedForms({ db, client, maxHistoryPages: 2 });
    const before = await db.consolidatedText.findFirstOrThrow();

    const summary = await syncConsolidatedForms({ db, client, watchKey: "codul-fiscal", maxHistoryPages: 2 });
    expect(summary.codes[0]).toMatchObject({ status: "unchanged", historyPagesFetched: 0 });
    expect(requested).toEqual(["5001", "315385", "5001"]);
    expect(await db.consolidatedText.count()).toBe(1);
    expect((await db.consolidatedText.findFirstOrThrow()).lastCheckedAt.getTime()).toBeGreaterThanOrEqual(before.lastCheckedAt.getTime());
  });

  it("leaves old texts pending when the page budget is spent and fills them in the next run", async () => {
    await ingest([CODE]);
    const { client, requested } = scriptedClient(PAGES);
    const first = await syncConsolidatedForms({ db, client, watchKey: "codul-fiscal", maxHistoryPages: 0 });
    expect(first.codes[0]).toMatchObject({ status: "created", pendingOldTexts: 1 });
    expect((await changes()).map((c) => c.oldStatus)).toEqual(["NEW_PROVISION", "PENDING"]);

    const second = await syncConsolidatedForms({ db, client, watchKey: "codul-fiscal", maxHistoryPages: 1 });
    expect(second.codes[0]).toMatchObject({ status: "unchanged", pendingOldTexts: 0, historyPagesFetched: 1 });
    expect((await changes()).map((c) => c.oldStatus)).toEqual(["NEW_PROVISION", "FOUND"]);
    expect(requested).toEqual(["5001", "5001", "315385"]);
  });

  it("stores a newer consolidation as current and keeps the previous one", async () => {
    await ingest([CODE]);
    const older = scriptedClient({ "5001": page(ART_331_BEFORE, ["25.10.2026"], "315385") });
    await syncConsolidatedForms({ db, client: older.client, watchKey: "codul-fiscal", maxHistoryPages: 0 });

    // The older page is already stored under its document id: no request for it.
    const newer = scriptedClient(PAGES);
    await syncConsolidatedForms({ db, client: newer.client, watchKey: "codul-fiscal", maxHistoryPages: 2 });
    expect(newer.requested).toEqual(["5001"]);
    const texts = await db.consolidatedText.findMany({ orderBy: { asOf: "asc" }, select: { asOf: true, isCurrent: true } });
    expect(texts.map((t) => [t.asOf.toISOString().slice(0, 10), t.isCurrent])).toEqual([
      ["2026-10-25", false],
      ["2026-12-11", true],
    ]);
  });

  it("reports a code without a text record and fetches nothing", async () => {
    const { client, requested } = scriptedClient(PAGES);
    const summary = await syncConsolidatedForms({ db, client, watchKey: "codul-fiscal" });
    expect(summary.codes[0]).toMatchObject({ status: "no-record" });
    expect(requested).toEqual([]);
  });

  it("keeps the newer text when the portal shows an older one, and restores a newer one stored before", async () => {
    await ingest([CODE, OUG52]);
    const current = async () => (await db.consolidatedText.findMany({ where: { isCurrent: true } })).map((t) => t.asOf.toISOString().slice(0, 10));
    await syncConsolidatedForms({ db, client: scriptedClient(PAGES).client, watchKey: "codul-fiscal" });

    const stale = { ...PAGES, "5001": PAGES["315385"] };
    const older = await syncConsolidatedForms({ db, client: scriptedClient(stale).client, watchKey: "codul-fiscal" });
    expect(older.codes[0]).toMatchObject({ status: "older-page" });
    expect(await current()).toEqual(["2026-12-11"]);

    // What happened on 2026-12-29: the older text had become the current one.
    const newer = await db.consolidatedText.findFirstOrThrow({ where: { isCurrent: true } });
    const { id: _id, createdAt: _c, history, preamble, ...copy } = newer;
    await db.consolidatedText.update({ where: { id: newer.id }, data: { isCurrent: false } });
    await db.consolidatedText.create({ data: { ...copy, history: history as Prisma.InputJsonValue, preamble: preamble as Prisma.InputJsonValue, contentHash: "0".repeat(64), asOf: new Date("2026-10-25"), isCurrent: true } });
    const mixUp = () => db.$transaction([db.consolidatedText.updateMany({ data: { isCurrent: false } }), db.consolidatedText.updateMany({ where: { contentHash: "0".repeat(64) }, data: { isCurrent: true } })]);
    // The portal still shows the older one: the newer stored text comes back anyway.
    await syncConsolidatedForms({ db, client: scriptedClient(stale).client, watchKey: "codul-fiscal" });
    expect(await current()).toEqual(["2026-12-11"]);
    await mixUp();
    expect(await current()).toEqual(["2026-10-25"]);
    await syncConsolidatedForms({ db, client: scriptedClient(PAGES).client, watchKey: "codul-fiscal" });
    expect(await current()).toEqual(["2026-12-11"]);
  });
});

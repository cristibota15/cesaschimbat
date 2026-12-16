import type { Db, Prisma } from "@lege/db";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createImportJob, runSearchImport } from "../../src/ingest/import-runner.js";
import { MonitorulOficialClient } from "../../src/providers/monitorul-oficial/latest-acts.js";
import { SourceAccessDeniedError } from "../../src/http/errors.js";
import { resolveWatchedRecords, classifyWatchedActs, linkMoNotices, runMoLatestCheck } from "../../src/watch/watch-store.js";
import { watchedAct } from "../../src/watch/scope.js";
import { readFixture, syntheticAct, syntheticSearchResponse, type SyntheticLegi } from "../helpers.js";
import { resetDb, ScriptedAuthoritativeProvider, testDb } from "./db.js";

const db: Db = testDb();
afterAll(async () => db.$disconnect());
beforeEach(async () => resetDb(db));

// ---------- helpers ----------

async function ingest(records: SyntheticLegi[]) {
  const provider = new ScriptedAuthoritativeProvider(() => syntheticSearchResponse(records));
  const query = { title: "test" };
  const jobId = await createImportJob(db, provider, { kind: "TARGETED", params: { query } as unknown as Prisma.InputJsonValue, triggeredBy: "test" });
  return runSearchImport({ db, provider, importJobId: jobId, query, maxPages: 1 });
}

/** SYNTHETIC act in the portal's Titlu format. */
function act(id: number, o: { tip: string; numar: string; heading: string; emitent?: string; issue: string; issueDate: string; text?: string }): SyntheticLegi {
  const emitent = o.emitent ?? "Guvernul României";
  return syntheticAct(id, {
    TipAct: o.tip,
    Numar: o.numar,
    Emitent: emitent,
    DataVigoare: "2026-12-15",
    Titlu: ` ${o.heading}   EMITENT   ${emitent}   PUBLICAT ÎN \n Monitorul Oficial nr. ${o.issue} din ${o.issueDate}   `,
    Text: o.text ?? ` ${o.heading}\n Articolul 1   Prevedere de TEST sintetic.`,
  });
}

const CODE = act(5001, {
  tip: "CODUL FISCAL",
  numar: "0",
  heading: "CODUL FISCAL din 8 septembrie 2015 ( Legea nr. 227/2015 )",
  emitent: "Parlamentul",
  issue: "688",
  issueDate: "10 septembrie 2015",
});
const OUG60 = act(5002, {
  tip: "ORDONANȚĂ DE URGENȚĂ",
  numar: "60",
  heading: "ORDONANȚĂ DE URGENȚĂ nr. 60 din 12 decembrie 2026 pentru modificarea și completarea Legii nr. 227/2015 privind Codul fiscal",
  issue: "1030",
  issueDate: "16 decembrie 2026",
});

async function makeFollower(email = "follower@example.ro") {
  const user = await db.user.create({ data: { email } });
  const code = await db.legalAct.findFirstOrThrow({ where: { title: { startsWith: "CODUL FISCAL" } } });
  await db.userLegislativeAlert.create({ data: { userId: user.id, legalActId: code.id } });
  return user;
}

const matches = () => db.watchMatch.findMany({ include: { legalAct: { select: { title: true } } } });

// ---------- MO page builders ----------

interface Slide {
  issue?: string;
  date?: string;
  issuer?: string;
  title: string;
  nr?: string;
  nrDate?: string;
}

function slideHtml(s: Slide): string {
  const issue = s.issue ?? "1030";
  const bis = /bis/.test(issue);
  const href = bis ? `/Monitorul-Oficial--PI-bis--${issue.split(" ")[0]}--2026.html` : `/Monitorul-Oficial--PI--${issue}--2026.html`;
  return `<div class="swiper-slide">
 <div style="padding:15px;"><h4><a href="${href}" target="_blank"><i class="fas fa-file-pdf"></i> M. Of. nr. <strong>${issue}</strong> din <strong>${s.date ?? "16 Decembrie 2026"}</strong></a></h4>
 <p class="pemt">${s.issuer ?? "Guvernul României"}</p>
 <p style="text-align:justify;">${s.title}</p>
 <p class="pnr">Nr. ${s.nr ?? "1"}<br>${s.nrDate ?? "12 Decembrie 2026"}</p></div></div>`;
}

const page = (slides: Slide[], heading = "Cele mai recente acte publicate în Monitorul Oficial, Partea I.") =>
  `<html><body><section><h5>${heading}</h5><div class="swiper-wrapper">${slides.map(slideHtml).join("\n")}</div></section></body></html>`;

function client(respond: () => Response | Promise<Response>) {
  return new MonitorulOficialClient({ userAgent: "lege-update-test/0", baseUrl: "https://mo.test", minIntervalMs: 0, maxRetries: 0, fetchImpl: async () => respond() });
}
const htmlClient = (html: string) => client(() => new Response(html, { status: 200, headers: { "content-type": "text/html" } }));
const check = (html: string) => runMoLatestCheck({ db, client: htmlClient(html), triggeredBy: "test" });

const fiscalSlide: Slide = {
  title: "Ordonanță de urgență pentru modificarea și completarea Legii nr. 227/2015 privind Codul fiscal",
  nr: "60",
  nrDate: "12 Decembrie 2026",
};

// ---------- tests ----------

describe("classifyWatchedActs", () => {
  it("resolves the Codul fiscal text record and gives it no match itself", async () => {
    await ingest([CODE]);
    const records = await resolveWatchedRecords(db, watchedAct("codul-fiscal")!);
    expect(records).toHaveLength(1);
    expect(records[0]!.title).toMatch(/^CODUL FISCAL/);
    await classifyWatchedActs(db);
    expect(await db.watchMatch.count()).toBe(0);
  });

  it("records an amendment and notifies followers once, idempotently", async () => {
    await ingest([CODE]);
    const user = await makeFollower();
    await ingest([OUG60]);

    const summary = await classifyWatchedActs(db);
    expect(summary.notified).toBe(1);
    const [m] = await matches();
    expect(await db.watchMatch.count()).toBe(1);
    expect(m).toMatchObject({ watchKey: "codul-fiscal", kind: "AMENDS", foundIn: "title", detectedBy: "TEXT_PARSER" });
    expect(m!.confidence).toBeLessThan(1);

    const notes = await db.notification.findMany();
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ userId: user.id, kind: "watch.update" });
    const payload = notes[0]!.payload as Record<string, unknown>;
    expect(payload).toMatchObject({ watchKey: "codul-fiscal", kind: "AMENDS" });
    expect(payload["slug"]).toBeTruthy();
    expect(payload["publication"]).toMatchObject({ number: "1030" });

    // Second run: checkpoint, nothing new.
    expect(await classifyWatchedActs(db)).toMatchObject({ created: 0, notified: 0 });
    // Full re-read: matches unchanged, no duplicate notification.
    expect(await classifyWatchedActs(db, { all: true })).toMatchObject({ created: 0, notified: 0 });
    expect(await db.watchMatch.count()).toBe(1);
    expect(await db.notification.count()).toBe(1);
  });

  it("stores a promulgation decree as MENTIONS without notifying", async () => {
    await ingest([CODE]);
    await makeFollower();
    await ingest([
      act(5003, {
        tip: "DECRET",
        numar: "900",
        heading: "DECRET nr. 900 din 11 decembrie 2026 pentru promulgarea Legii pentru modificarea Legii nr. 227/2015 privind Codul fiscal",
        emitent: "Președintele României",
        issue: "1029",
        issueDate: "15 decembrie 2026",
      }),
    ]);
    await classifyWatchedActs(db);
    expect(await matches()).toMatchObject([{ watchKey: "codul-fiscal", kind: "MENTIONS" }]);
    expect(await db.notification.count()).toBe(0);
  });

  it("reads the amending formula in the text when the title names nothing", async () => {
    await ingest([CODE]);
    await makeFollower();
    await ingest([
      act(5004, {
        tip: "ORDONANȚĂ DE URGENȚĂ",
        numar: "61",
        heading: "ORDONANȚĂ DE URGENȚĂ nr. 61 din 12 decembrie 2026 privind unele măsuri fiscal-bugetare",
        issue: "1030",
        issueDate: "16 decembrie 2026",
        text:
          " ORDONANȚĂ DE URGENȚĂ nr. 61 din 12 decembrie 2026 privind unele măsuri fiscal-bugetare\n Articolul I\n Legea nr. 227/2015 privind Codul fiscal, publicată în Monitorul Oficial al României, Partea I, nr. 688 din 10 septembrie 2015, cu modificările și completările ulterioare, se modifică și se completează după cum urmează:",
      }),
    ]);
    await classifyWatchedActs(db);
    expect(await matches()).toMatchObject([{ watchKey: "codul-fiscal", kind: "AMENDS", foundIn: "text" }]);
    expect(await db.notification.count()).toBe(1);
  });

  it("does not match a text that only says 'Codul fiscal' with an unrelated verb", async () => {
    await ingest([
      act(5005, {
        tip: "ORDIN",
        numar: "70",
        heading: "ORDIN nr. 70 din 12 decembrie 2026 privind un formular de TEST sintetic",
        issue: "1030",
        issueDate: "16 decembrie 2026",
        text:
          " ORDIN nr. 70 din 12 decembrie 2026 privind un formular de TEST sintetic\n Articolul 1\n Pentru operațiunea prevăzută la art. 364 din Codul fiscal, autorizația de destinatar înregistrat se modifică conform procedurii de TEST sintetic.",
      }),
    ]);
    await classifyWatchedActs(db);
    expect((await matches()).filter((m) => m.kind !== "MENTIONS")).toEqual([]);
  });

  it("ignores amendments of the 2003 code", async () => {
    await ingest([
      act(5006, {
        tip: "LEGE",
        numar: "367",
        heading: "LEGE nr. 367 din 20 noiembrie 2009 pentru modificarea Legii nr. 571/2003 privind Codul fiscal",
        emitent: "Parlamentul",
        issue: "800",
        issueDate: "24 noiembrie 2009",
      }),
    ]);
    await classifyWatchedActs(db);
    expect(await db.watchMatch.count()).toBe(0);
  });
});

describe("runMoLatestCheck", () => {
  const realPage = () => readFixture("monitoruloficial/2026-12-15/home-latest-acts.excerpt.html");

  it("stores the real page and its 12 notices", async () => {
    const s = await check(realPage());
    expect(s).toMatchObject({ status: "SUCCEEDED", listed: 12, newNotices: 12, watched: 0 });
    const job = await db.importJob.findUniqueOrThrow({ where: { id: s.importJobId }, include: { source: true } });
    expect(job).toMatchObject({ status: "SUCCEEDED" });
    expect(job.source.code).toBe("monitoruloficial-ro");
    expect(job.source.availability).toBe("AVAILABLE");
    expect(await db.rawSourceDocument.findMany()).toMatchObject([{ kind: "DOCUMENT_PAGE", parseStatus: "PARSED" }]);
    expect(await db.monitorulOficialNotice.count()).toBe(12);
  });

  it("a repeated page adds nothing, touches lastSeenAt and is no gap", async () => {
    await check(realPage());
    const before = await db.monitorulOficialNotice.findMany({ orderBy: { identityHash: "asc" } });
    const s = await check(realPage());
    expect(s).toMatchObject({ status: "SUCCEEDED", listed: 12, newNotices: 0, possibleGap: false });
    const after = await db.monitorulOficialNotice.findMany({ orderBy: { identityHash: "asc" } });
    expect(after).toHaveLength(12);
    for (const [i, n] of after.entries()) expect(n.lastSeenAt.getTime()).toBeGreaterThan(before[i]!.lastSeenAt.getTime());
    expect(await db.rawSourceDocument.count()).toBe(1);
  });

  it("flags a possible gap when every listed act is new after an earlier run", async () => {
    await check(realPage());
    const fresh = Array.from({ length: 12 }, (_, i): Slide => ({ issue: "1031", date: "17 Decembrie 2026", title: `Hotărâre privind un act de TEST sintetic numărul ${i + 1}`, nr: String(100 + i) }));
    const s = await check(page(fresh));
    expect(s).toMatchObject({ status: "SUCCEEDED", newNotices: 12, possibleGap: true });
    expect(await db.syncLog.count({ where: { level: "WARN", event: "mo.possible_gap" } })).toBe(1);
  });

  it("a fiscal notice notifies followers of the Codul fiscal", async () => {
    await ingest([CODE]);
    const user = await makeFollower();
    const s = await check(page([fiscalSlide, { title: "Hotărâre privind un act de TEST sintetic", nr: "5" }]));
    expect(s).toMatchObject({ newNotices: 2, watched: 1, notified: 1 });
    const notice = await db.monitorulOficialNotice.findFirstOrThrow({ where: { watchKeys: { has: "codul-fiscal" } } });
    expect(notice).toMatchObject({ watchKeys: ["codul-fiscal"], watchKind: "AMENDS" });
    const notes = await db.notification.findMany();
    expect(notes).toMatchObject([{ userId: user.id, kind: "watch.mo_notice" }]);
    expect(notes[0]!.payload).toMatchObject({ watchKey: "codul-fiscal", kind: "AMENDS", noticeId: notice.id });
  });

  it("reads a Partea I bis issue", async () => {
    await check(page([{ issue: "963 bis", title: "Hotărâre privind un act de TEST sintetic", nr: "7" }]));
    expect(await db.monitorulOficialNotice.findFirstOrThrow()).toMatchObject({ part: "I bis", issueNumber: "963 bis" });
  });

  it("fails loudly, without throwing, when the block heading is missing", async () => {
    const s = await check(page([{ title: "Hotărâre de TEST sintetic" }], "Alt titlu"));
    expect(s.status).toBe("FAILED");
    const job = await db.importJob.findUniqueOrThrow({ where: { id: s.importJobId }, include: { source: true } });
    expect(job).toMatchObject({ status: "FAILED", errorCode: "SOURCE_FORMAT_CHANGED" });
    expect(job.source.availability).toBe("DEGRADED");
    expect(await db.rawSourceDocument.findMany()).toMatchObject([{ parseStatus: "FAILED" }]);
    expect(await db.syncLog.count({ where: { level: "ERROR", event: "mo.latest_empty" } })).toBe(1);
    expect(await db.monitorulOficialNotice.count()).toBe(0);
  });

  it("throws on HTTP 403 and marks the source ACCESS_DENIED", async () => {
    const c = client(() => new Response("denied", { status: 403 }));
    await expect(runMoLatestCheck({ db, client: c, triggeredBy: "test" })).rejects.toBeInstanceOf(SourceAccessDeniedError);
    const job = await db.importJob.findFirstOrThrow({ include: { source: true } });
    expect(job.status).toBe("FAILED");
    expect(job.source.availability).toBe("ACCESS_DENIED");
  });
});

describe("linkMoNotices", () => {
  const noticeSlide: Slide = { issue: "1030", date: "16 Decembrie 2026", title: "Ordonanță de urgență privind un act de TEST sintetic", nr: "60", nrDate: "12 Decembrie 2026" };

  it("links a notice to the single act of the same issue and number", async () => {
    await check(page([noticeSlide]));
    expect(await linkMoNotices(db)).toBe(0);
    await ingest([OUG60]);
    expect(await linkMoNotices(db)).toBe(1);
    const act60 = await db.legalAct.findFirstOrThrow({ where: { actNumber: "60" } });
    expect(await db.monitorulOficialNotice.findFirstOrThrow()).toMatchObject({ legalActId: act60.id });
    expect(await linkMoNotices(db)).toBe(0);
  });

  it("does not link when two acts fit and the notice has no number", async () => {
    await check(page([{ ...noticeSlide, nr: undefined }]));
    // A notice without "Nr." lists "Nr. 1" in the builder; drop the number explicitly.
    await db.monitorulOficialNotice.updateMany({ data: { actNumber: null } });
    await ingest([OUG60, act(5007, { tip: "ORDIN", numar: "61", heading: "ORDIN nr. 61 din 12 decembrie 2026 privind un act de TEST sintetic", issue: "1030", issueDate: "16 decembrie 2026" })]);
    expect(await linkMoNotices(db)).toBe(0);
    expect(await db.monitorulOficialNotice.findFirstOrThrow()).toMatchObject({ legalActId: null });
  });
});

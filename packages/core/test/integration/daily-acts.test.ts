import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { syncDailyActs } from "../../src/days/daily-acts.js";
import { syntheticAct, syntheticSearchResponse } from "../helpers.js";
import { resetDb, ScriptedAuthoritativeProvider, testDb } from "./db.js";

const db = testDb();
beforeEach(() => resetDb(db));
afterAll(() => db.$disconnect());

const NOW = new Date("2026-12-29T07:30:00Z");
const later = new Date("2026-12-29T08:00:00Z");
/** `total` acts, ten to a page. */
const source = (total: number) =>
  new ScriptedAuthoritativeProvider((_q, page) =>
    syntheticSearchResponse(Array.from({ length: Math.max(0, Math.min(10, total - (page - 1) * 10)) }, (_, i) => syntheticAct(1000 + (page - 1) * 10 + i))),
  );

describe("syncDailyActs", () => {
  it("reads the newest pages first and finishes the year over several runs", async () => {
    const provider = source(118); // 12 pages
    const first = await syncDailyActs({ db, provider, now: () => NOW, deadline: later, tailPages: 3, sweepPages: 4 });
    expect(first).toMatchObject({ year: 2026, lastPage: 12, pagesRead: 7, actsCreated: 68, sweepNext: 5, sweepsCompleted: 0, stopped: "done" });
    const second = await syncDailyActs({ db, provider, now: () => NOW, deadline: later, tailPages: 3, sweepPages: 9 });
    expect(second).toMatchObject({ actsCreated: 50, sweepNext: 0, sweepsCompleted: 1 });
    expect(await db.legalAct.count()).toBe(118);
    // It starts looking from the page remembered.
    expect(second.probes).toBeLessThanOrEqual(3);
  });

  it("finds acts added since the last run and creates nothing twice", async () => {
    await syncDailyActs({ db, provider: source(35), now: () => NOW, deadline: later });
    const next = await syncDailyActs({ db, provider: source(47), now: () => NOW, deadline: later });
    expect(next).toMatchObject({ lastPage: 5, actsCreated: 12 });
    expect(await db.legalAct.count()).toBe(47);
  });

  it("stops at the deadline and goes on from there", async () => {
    let clock = NOW.getTime();
    const provider = source(200);
    const inner = provider.searchPage.bind(provider);
    provider.searchPage = async (q, p) => {
      clock += 60_000;
      return inner(q, p);
    };
    const run = () => syncDailyActs({ db, provider, now: () => new Date(clock), deadline: new Date(clock + 18 * 60_000), tailPages: 5 });
    const first = await run();
    expect(first.stopped).toBe("time");
    let last = first;
    for (let i = 0; i < 6 && !last.sweepsCompleted; i++) last = await run();
    expect(last.sweepsCompleted).toBe(1);
    expect(await db.legalAct.count()).toBe(200);
  });

  it("reads past empty and short pages in the middle of the list", async () => {
    const provider = new ScriptedAuthoritativeProvider((_q, page) =>
      syntheticSearchResponse(page > 12 || page === 9 ? [] : Array.from({ length: page === 4 ? 3 : 10 }, (_, i) => syntheticAct(1000 + page * 10 + i))),
    );
    await syncDailyActs({ db, provider, now: () => NOW, deadline: later });
    // 12 pages: one empty, one with 3 records.
    const last = (await syncDailyActs({ db, provider, now: () => NOW, deadline: later })).lastPage;
    expect(last).toBeGreaterThan(0);
    const ids = new Set((await db.legalAct.findMany({ select: { sourceIdentifier: true } })).map((a) => a.sourceIdentifier));
    expect([...ids].length).toBe(103);
  });
});

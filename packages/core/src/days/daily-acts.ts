import type { Db, Prisma } from "@lege/db";
import { createImportJob, ensureSource, runSearchImport } from "../ingest/import-runner.js";
import { silentLogger, type Logger } from "../logger.js";
import type { LegislativeProvider, SearchQuery } from "../providers/types.js";
import { watchSearchYear } from "../watch/scope.js";

/**
 * Every act of the year from legislatie.just.ro, for the day-by-day history.
 *
 * The source has no "changed since" filter and lists a year only roughly in
 * date order (DATA_SOURCES.md §1). Each run therefore
 * 1. finds the current last page, starting from the one seen last time;
 * 2. reads the tail, where new acts normally appear;
 * 3. spends the remaining time on a sweep from the newest pages back to page
 *    1, continued by the next run, so acts listed out of order are found too.
 */
export interface DailyActsState {
  lastPage: number;
  /** Next page of the backwards sweep; 0 when a sweep has just finished. */
  sweepNext: number;
  sweepsCompleted: number;
}

export interface DailyActsSummary {
  year: number;
  lastPage: number;
  probes: number;
  pagesRead: number;
  actsCreated: number;
  recordsFailed: number;
  sweepNext: number;
  sweepsCompleted: number;
  /** Why the run ended: "done" or "time". */
  stopped: "done" | "time";
}

export interface DailyActsArgs {
  db: Db;
  provider: LegislativeProvider;
  now?: () => Date;
  /** Stop starting new pages after this instant. */
  deadline: Date;
  /** Pages re-read at the end of the list on every run. */
  tailPages?: number;
  /** Most sweep pages in one run until the year has been read once. */
  sweepPages?: number;
  /**
   * The same afterwards, when the sweep only looks for acts listed out of order.
   * With the defaults, four runs a day make about 1,100 requests a week, inside
   * the volume described to the portal's operator (DATA_SOURCES.md, "Reuse conditions").
   */
  steadySweepPages?: number;
  signal?: AbortSignal;
  logger?: Logger;
}

const CHUNK = 5;

export function dailyActsCheckpointKey(year: number): string {
  return `daily-acts:${year}`;
}

/** The last page that has records, found with few requests. `start` is a guess. */
export async function findLastPage(hasRecords: (page: number) => Promise<boolean>, start: number): Promise<number> {
  let lo = 0; // known to have records (0 = none known)
  let hi: number;
  let step = 1;
  let page = Math.max(1, start);
  if (await hasRecords(page)) {
    lo = page;
    for (;;) {
      page = lo + step;
      if (!(await hasRecords(page))) break;
      lo = page;
      step *= 2;
    }
    hi = page;
  } else {
    hi = page;
    while (hi > 1) {
      page = Math.max(1, hi - step);
      if (await hasRecords(page)) {
        lo = page;
        break;
      }
      hi = page;
      step *= 2;
    }
  }
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2);
    if (await hasRecords(mid)) lo = mid;
    else hi = mid;
  }
  return lo;
}

export async function syncDailyActs(args: DailyActsArgs): Promise<DailyActsSummary> {
  const { db, provider } = args;
  const now = args.now ?? (() => new Date());
  const log = args.logger ?? silentLogger;
  const year = watchSearchYear(now());
  const query: SearchQuery = { year };
  const source = await ensureSource(db, provider);
  const where = { sourceId_key: { sourceId: source.id, key: dailyActsCheckpointKey(year) } };
  const saved = (await db.syncCheckpoint.findUnique({ where }))?.cursor as Partial<DailyActsState> | null | undefined;

  const summary: DailyActsSummary = {
    year,
    lastPage: 0,
    probes: 0,
    pagesRead: 0,
    actsCreated: 0,
    recordsFailed: 0,
    sweepNext: saved?.sweepNext ?? 0,
    sweepsCompleted: saved?.sweepsCompleted ?? 0,
    stopped: "done",
  };
  const outOfTime = () => now() >= args.deadline || !!args.signal?.aborted;

  summary.lastPage = await findLastPage(async (page) => {
    summary.probes++;
    const r = await provider.searchPage(query, page, args.signal);
    return r.records.length + r.failures.length > 0;
  }, saved?.lastPage ?? 1);
  if (!summary.lastPage) return summary;

  const save = () => {
    const cursor = { lastPage: summary.lastPage, sweepNext: summary.sweepNext, sweepsCompleted: summary.sweepsCompleted } satisfies DailyActsState as unknown as Prisma.InputJsonValue;
    return db.syncCheckpoint.upsert({ where, create: { sourceId: source.id, key: dailyActsCheckpointKey(year), cursor }, update: { cursor } });
  };
  await save();

  /** Reads pages from..to in one import job. */
  const read = async (from: number, to: number, part: "tail" | "sweep") => {
    const maxPages = to - from + 1;
    const importJobId = await createImportJob(db, provider, {
      kind: "INCREMENTAL",
      params: { query: { ...query }, fromPage: from, maxPages, daily: part } as Prisma.InputJsonValue,
      triggeredBy: `daily-acts:${part}`,
    });
    const s = await runSearchImport({ db, provider, importJobId, query, fromPage: from, maxPages, logger: log, ...(args.signal ? { signal: args.signal } : {}) });
    summary.pagesRead += s.pagesFetched;
    summary.actsCreated += s.actsCreated;
    summary.recordsFailed += s.recordsFailed;
  };

  // Newest pages first, in both parts: if time runs out, the latest days are the ones already read.
  const tailFrom = Math.max(1, summary.lastPage - (args.tailPages ?? 15) + 1);
  // An empty page can hide the pages after it from the search above: never read less far than last time.
  for (let to = Math.max(summary.lastPage, saved?.lastPage ?? 0); to >= tailFrom; to -= CHUNK) {
    if (outOfTime()) return { ...summary, stopped: "time" };
    await read(Math.max(tailFrom, to - CHUNK + 1), to, "tail");
  }

  let budget = summary.sweepsCompleted ? (args.steadySweepPages ?? 20) : (args.sweepPages ?? 200);
  if (summary.sweepNext < 1 || summary.sweepNext >= tailFrom) summary.sweepNext = tailFrom - 1;
  while (summary.sweepNext >= 1 && budget > 0) {
    if (outOfTime()) {
      await save();
      return { ...summary, stopped: "time" };
    }
    const from = Math.max(1, summary.sweepNext - Math.min(CHUNK, budget) + 1);
    await read(from, summary.sweepNext, "sweep");
    budget -= summary.sweepNext - from + 1;
    summary.sweepNext = from - 1;
    if (summary.sweepNext < 1) summary.sweepsCompleted++;
    await save();
  }
  log.info({ ...summary }, "daily acts read");
  return summary;
}

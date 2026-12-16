import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  deliverNotificationEmails,
  rebuildTitleRelationships,
  classifyWatchedActs,
  resolveWatchedRecords,
  runMoLatestCheck,
  watchedActsInScope,
  watchSearches,
  countOutdatedDerivations,
  createImportJob,
  createReprocessJob,
  DERIVATION_VERSION,
  ensureSource,
  FixtureSoapProvider,
  JUST_RO_SOURCE_CODE,
  JustRoSoapClient,
  JustRoSoapProvider,
  parseSearchResponse,
  configureSearchIndexes,
  reprocessDerivations,
  runSearchImport,
  syncConsolidatedForms,
  syncSearchIndex,
  SourceError,
} from "@lege/core";
import { createPrismaClient } from "@lege/db";
import { Meilisearch } from "meilisearch";
import pino from "pino";
import { loadConfig } from "./config.js";
import { createNotificationSender } from "./mailer.js";
import { createDocumentPageClient, createMoClient, createProvider } from "./providers.js";
import { SearchQuerySchema } from "./queues.js";

const USAGE = `Usage:
  tsx src/cli.ts probe [--save-dir DIR]
      Calls GetToken and one Search (Legea 53/2003) against legislatie.just.ro,
      prints what happened, records source availability, saves raw responses.
  tsx src/cli.ts import-fixture
      Imports the captured third-party response (fixture:ro-eli-mcp). Never VERIFIED.
  tsx src/cli.ts import-search [--title T] [--text T] [--year Y] [--number N] [--max-pages P]
      Targeted import from legislatie.just.ro. --max-pages is capped by JUST_RO_MAX_PAGES_PER_JOB.
  tsx src/cli.ts reprocess [--act SLUG_OR_ID]... [--limit N] [--dry-run]
      Rebuilds articles, metadata and issues from stored raw records with the
      current parser. Database only; never contacts a source.
  tsx src/cli.ts search-reindex [--all]
      Configures the Meilisearch indexes and writes documents for acts changed
      since they were last indexed (--all: every act, and removes stale ones).
  tsx src/cli.ts relations-rebuild
      Recomputes relationship hints from every act title (TEXT_PARSER,
      confidence < 1) and links hints whose target exists exactly once.
  tsx src/cli.ts measure-year --year Y [--max-requests N] [--out FILE]
      Estimates how many records Search returns for SearchAn=Y by locating the
      last non-empty page (doubling, then binary search). At most N requests
      (default 20, cap 30). Stores no acts; writes a summary JSON.
  tsx src/cli.ts watch-seed [--scope fiscal] [--max-pages P]
      Imports the watched acts' own records (seed searches, default 2 pages each)
      and prints which stored records each watched act resolves to.
  tsx src/cli.ts watch-sync [--scope fiscal] [--dry-run]
      Runs the scope's daily legislatie.just.ro searches now (page cap
      WATCH_MAX_PAGES_PER_QUERY), then classifies. --dry-run prints the searches.
  tsx src/cli.ts watch-classify [--all] [--limit N]
      Reads acts changed since the last run (--all: every act) against the
      watched acts. Database only.
  tsx src/cli.ts consolidated-sync [--code KEY] [--max-history N]
      Reads the consolidated form of each fiscal code from legislatie.just.ro
      (one page per code), stores a new consolidation and fills the text before
      each change from earlier consolidations, fetching at most N of them
      (default 3; 0 = database only).
  tsx src/cli.ts mo-latest
      Reads the monitoruloficial.ro home page once and records the listed acts.
  tsx src/cli.ts notify-email [--dry-run]
      Emails each user a summary of their unread, unsent notifications (needs
      SMTP_URL). --dry-run prints the emails and sends nothing.`;

async function probe(saveDir: string): Promise<number> {
  const config = loadConfig();
  const client = new JustRoSoapClient({
    endpoint: config.JUST_RO_SOAP_ENDPOINT,
    userAgent: config.JUST_RO_USER_AGENT,
    timeoutMs: config.JUST_RO_TIMEOUT_MS,
    minIntervalMs: config.JUST_RO_MIN_INTERVAL_MS,
    maxRetries: 0,
  });
  const provider = new JustRoSoapProvider(client);
  const db = createPrismaClient(config.DATABASE_URL);
  mkdirSync(saveDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");

  console.log(`Endpoint:   ${client.endpoint}`);
  console.log(`User-Agent: ${config.JUST_RO_USER_AGENT}`);
  const availability = await provider.checkAvailability();
  console.log(`GetToken:   ${availability.status} (${availability.detail}, ${availability.latencyMs} ms)`);
  await ensureSource(db, provider);
  await db.legislativeSource.update({
    where: { code: JUST_RO_SOURCE_CODE },
    data: {
      availability: availability.status,
      availabilityDetail: availability.detail.slice(0, 1000),
      availabilityCheckedAt: availability.checkedAt,
    },
  });

  let exitCode = availability.status === "AVAILABLE" ? 0 : 2;
  if (availability.status === "AVAILABLE") {
    try {
      const res = await client.search({ number: 53, year: 2003 }, 1, 10);
      const file = resolve(saveDir, `search-53-2003-${stamp}.xml`);
      writeFileSync(file, res.body);
      console.log(`Search:     HTTP ${res.httpStatus}, ${res.body.length} chars, saved to ${file}`);
      const { records, failures } = parseSearchResponse(res.body, res.httpStatus);
      console.log(`Parsed:     ${records.length} record(s), ${failures.length} unparseable`);
      for (const r of records) {
        console.log(`  - ${r.rawActType} nr. ${r.rawNumber ?? "?"} | id ${r.sourceIdentifier} | DataVigoare ${r.rawEffectiveDate ?? "-"} | text ${r.rawText.length} chars`);
      }
    } catch (err) {
      exitCode = 3;
      console.log(`Search:     FAILED ${err instanceof SourceError ? err.code : ""} ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  await db.$disconnect();
  return exitCode;
}

async function importFixture(): Promise<number> {
  const config = loadConfig();
  const db = createPrismaClient(config.DATABASE_URL);
  const body = readFileSync(resolve(__dirname, "../../../packages/core/test/fixtures/third-party/ro-eli-mcp/search_2018_190.xml"), "utf8");
  const provider = new FixtureSoapProvider("fixture:ro-eli-mcp", "Captured response published by the ro-eli-mcp project (not verified by us)", [{ body }]);
  const query = { year: 2018, number: 190 };
  const importJobId = await createImportJob(db, provider, { kind: "MANUAL", params: { query, fixture: "ro-eli-mcp/search_2018_190.xml" }, triggeredBy: "cli:import-fixture" });
  const summary = await runSearchImport({ db, provider, importJobId, query, maxPages: 1 });
  console.log(JSON.stringify(summary, null, 2));
  await db.$disconnect();
  return summary.status === "FAILED" ? 1 : 0;
}

async function importSearch(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      title: { type: "string" },
      text: { type: "string" },
      year: { type: "string" },
      number: { type: "string" },
      "max-pages": { type: "string", default: "1" },
    },
  });
  const query = SearchQuerySchema.parse({
    title: values.title,
    text: values.text,
    year: values.year ? Number(values.year) : undefined,
    number: values.number ? Number(values.number) : undefined,
  });
  const config = loadConfig();
  const maxPages = Math.min(Number(values["max-pages"]), config.JUST_RO_MAX_PAGES_PER_JOB);
  const db = createPrismaClient(config.DATABASE_URL);
  const provider = createProvider(JUST_RO_SOURCE_CODE, config);
  const logger = pino({ level: config.LOG_LEVEL, base: { service: "cli" } });
  const importJobId = await createImportJob(db, provider, { kind: "TARGETED", params: { query, maxPages }, triggeredBy: "cli:import-search" });
  try {
    const summary = await runSearchImport({ db, provider, importJobId, query, maxPages, logger });
    console.log(JSON.stringify(summary, null, 2));
    return summary.status === "FAILED" ? 1 : 0;
  } catch (err) {
    console.error(`Import ${importJobId} failed: ${err instanceof Error ? err.message : String(err)}`);
    return 1;
  } finally {
    await db.$disconnect();
  }
}

async function reprocess(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: {
      act: { type: "string", multiple: true },
      limit: { type: "string" },
      "dry-run": { type: "boolean", default: false },
    },
  });
  const config = loadConfig();
  const db = createPrismaClient(config.DATABASE_URL);
  const logger = pino({ level: config.LOG_LEVEL, base: { service: "cli" } });
  try {
    let legalActIds: string[] | undefined;
    if (values.act?.length) {
      const uuid = /^[0-9a-f-]{36}$/i;
      const acts = await db.legalAct.findMany({
        where: { OR: values.act.map((k) => (uuid.test(k) ? { id: k } : { slug: k })) },
        select: { id: true, slug: true },
      });
      const found = new Set(acts.flatMap((a) => [a.id, a.slug]));
      const missing = values.act.filter((k) => !found.has(k));
      if (missing.length) {
        console.error(`Unknown act(s): ${missing.join(", ")}`);
        return 1;
      }
      legalActIds = acts.map((a) => a.id);
    }
    const limit = values.limit ? Number(values.limit) : undefined;
    if (limit !== undefined && !(Number.isInteger(limit) && limit > 0)) {
      console.error("--limit must be a positive integer");
      return 64;
    }
    const dryRun = values["dry-run"] ?? false;
    let failed = false;
    for (const source of await db.legislativeSource.findMany({ orderBy: { code: "asc" } })) {
      const outdated = await countOutdatedDerivations(db, source.id);
      if (!outdated) continue;
      console.log(`${source.code}: ${outdated} version(s) derived by a parser older than version ${DERIVATION_VERSION}`);
      const params = { ...(legalActIds ? { legalActIds } : {}), ...(limit ? { limit } : {}), dryRun };
      const importJobId = await createReprocessJob(db, { sourceId: source.id, params, triggeredBy: "cli:reprocess" });
      const summary = await reprocessDerivations({ db, sourceId: source.id, importJobId, logger, ...params });
      console.log(JSON.stringify(summary, null, 2));
      failed ||= summary.status !== "SUCCEEDED";
    }
    return failed ? 1 : 0;
  } finally {
    await db.$disconnect();
  }
}

interface PageProbe {
  page: number;
  records: number;
  httpStatus: number | null;
  bytes: number;
  ms: number;
  firstDataVigoare: string | null;
  lastDataVigoare: string | null;
  /** Calendar year of each record's DataVigoare, counted. */
  years: Record<string, number>;
}

async function measureYear(argv: string[]): Promise<number> {
  const { values } = parseArgs({
    args: argv,
    options: { year: { type: "string" }, "max-requests": { type: "string", default: "20" }, out: { type: "string" } },
  });
  const year = Number(values.year);
  const maxRequests = Math.min(Number(values["max-requests"]), 30);
  if (!Number.isInteger(year) || year < 1800 || year > 2100 || !(maxRequests >= 2)) {
    console.error("--year must be a year and --max-requests >= 2");
    return 64;
  }
  const config = loadConfig();
  const client = new JustRoSoapClient({
    endpoint: config.JUST_RO_SOAP_ENDPOINT,
    userAgent: config.JUST_RO_USER_AGENT,
    timeoutMs: config.JUST_RO_TIMEOUT_MS,
    minIntervalMs: config.JUST_RO_MIN_INTERVAL_MS,
    maxRetries: 0,
  });
  const PAGE_SIZE = 10;
  const probes: PageProbe[] = [];
  const probe = async (page: number): Promise<PageProbe> => {
    const started = Date.now();
    const res = await client.search({ year }, page, PAGE_SIZE);
    const { records, failures } = parseSearchResponse(res.body, res.httpStatus);
    const dates = records.map((r) => r.rawEffectiveDate).filter((d): d is string => !!d);
    const years: Record<string, number> = {};
    for (const d of dates) years[d.slice(0, 4)] = (years[d.slice(0, 4)] ?? 0) + 1;
    const p: PageProbe = {
      page,
      records: records.length + failures.length,
      httpStatus: res.httpStatus,
      bytes: Buffer.byteLength(res.body),
      ms: Date.now() - started,
      firstDataVigoare: dates[0] ?? null,
      lastDataVigoare: dates.at(-1) ?? null,
      years,
    };
    probes.push(p);
    console.log(`page ${page}: ${p.records} record(s), ${p.bytes} bytes, ${p.ms} ms, DataVigoare ${p.firstDataVigoare ?? "-"} … ${p.lastDataVigoare ?? "-"}`);
    return p;
  };

  // Find a non-empty page lo and an empty page hi, then narrow the gap.
  let lo = 0;
  let hi: number | null = null;
  let lastFull: PageProbe | null = null;
  let page = 1;
  let stoppedBy: "found" | "request-limit" | "error" = "request-limit";
  try {
    while (probes.length < maxRequests) {
      const p = await probe(page);
      if (p.records === 0) {
        hi = page;
        break;
      }
      lo = page;
      lastFull = p;
      if (p.records < PAGE_SIZE) {
        hi = page + 1;
        break;
      }
      page *= 2;
    }
    while (hi !== null && hi - lo > 1 && probes.length < maxRequests) {
      const mid = Math.floor((lo + hi) / 2);
      const p = await probe(mid);
      if (p.records === 0) hi = mid;
      else {
        lo = mid;
        lastFull = p;
        if (p.records < PAGE_SIZE) hi = mid + 1;
      }
    }
    if (hi !== null && hi - lo === 1) stoppedBy = "found";
  } catch (err) {
    stoppedBy = "error";
    console.error(`Stopped: ${err instanceof Error ? err.message : String(err)}`);
  }

  const nonEmpty = probes.filter((p) => p.records > 0).sort((a, b) => a.page - b.page);
  const orderedAscending = nonEmpty.every(
    (p, i) => i === 0 || !p.firstDataVigoare || !nonEmpty[i - 1]!.lastDataVigoare || nonEmpty[i - 1]!.lastDataVigoare! <= p.firstDataVigoare,
  );
  const recordBytes = nonEmpty.reduce((a, p) => a + p.bytes, 0) / Math.max(1, nonEmpty.reduce((a, p) => a + p.records, 0));
  const estimatedRecords = stoppedBy === "found" && lastFull ? (lo - 1) * PAGE_SIZE + lastFull.records : null;
  const summary = {
    measuredAt: new Date().toISOString(),
    endpoint: client.endpoint,
    query: { SearchAn: year },
    pageSize: PAGE_SIZE,
    requests: probes.length,
    stoppedBy,
    lastNonEmptyPage: stoppedBy === "found" ? lo : null,
    lowerBoundPages: lo,
    estimatedRecords,
    averageBytesPerRecordInProbes: Math.round(recordBytes),
    pagesForFullScan: stoppedBy === "found" ? lo : null,
    hoursForFullScanAtMinInterval: stoppedBy === "found" ? +((lo * config.JUST_RO_MIN_INTERVAL_MS) / 3_600_000).toFixed(2) : null,
    dataVigoareAscendingAcrossProbedPages: orderedAscending,
    probes: probes.sort((a, b) => a.page - b.page),
  };
  const out = values.out ? resolve(process.cwd(), values.out) : null;
  if (out) {
    mkdirSync(resolve(out, ".."), { recursive: true });
    writeFileSync(out, `${JSON.stringify(summary, null, 2)}\n`);
    console.log(`Summary written to ${out}`);
  }
  console.log(JSON.stringify({ ...summary, probes: undefined }, null, 2));
  return stoppedBy === "error" ? 1 : 0;
}

async function searchReindex(all: boolean): Promise<number> {
  const config = loadConfig();
  const db = createPrismaClient(config.DATABASE_URL);
  const client = new Meilisearch({ host: config.MEILI_URL, apiKey: config.MEILI_MASTER_KEY });
  try {
    await configureSearchIndexes(client, config.MEILI_INDEX_PREFIX);
    let total = 0;
    for (;;) {
      const r = await syncSearchIndex(db, client, { prefix: config.MEILI_INDEX_PREFIX, ...(all ? { all: true } : { limit: 500 }) });
      total += r.indexed;
      console.log(JSON.stringify(r));
      if (all || r.remaining === 0 || r.indexed === 0) break;
    }
    console.log(`Indexed ${total} act(s)`);
    return 0;
  } finally {
    await db.$disconnect();
  }
}

async function relationsRebuild(): Promise<number> {
  const config = loadConfig();
  const db = createPrismaClient(config.DATABASE_URL);
  try {
    console.log(JSON.stringify(await rebuildTitleRelationships(db)));
    return 0;
  } finally {
    await db.$disconnect();
  }
}

function cliLogger(config: ReturnType<typeof loadConfig>) {
  return pino({ level: config.LOG_LEVEL, base: { service: "cli" } });
}

async function watchImport(scope: string, queries: Array<Record<string, unknown>>, maxPages: number, triggeredBy: string): Promise<boolean> {
  const config = loadConfig();
  const db = createPrismaClient(config.DATABASE_URL);
  const provider = createProvider(JUST_RO_SOURCE_CODE, config);
  const logger = cliLogger(config);
  let ok = true;
  try {
    for (const raw of queries) {
      const query = SearchQuerySchema.parse(raw);
      const importJobId = await createImportJob(db, provider, { kind: "INCREMENTAL", params: { query, maxPages, watch: scope }, triggeredBy });
      try {
        const s = await runSearchImport({ db, provider, importJobId, query, maxPages, logger });
        console.log(`${JSON.stringify(query)}: ${s.status}, ${s.pagesFetched} page(s), ${s.recordsSeen} record(s), ${s.actsCreated} new act(s), ${s.versionsCreated} new version(s)${s.reachedPageLimit ? ", STOPPED AT PAGE CAP" : ""}`);
        ok &&= s.status !== "FAILED";
      } catch (err) {
        ok = false;
        console.error(`${JSON.stringify(query)}: failed (${err instanceof Error ? err.message : String(err)})`);
      }
    }
    console.log(JSON.stringify(await classifyWatchedActs(db, { logger })));
    return ok;
  } finally {
    await db.$disconnect();
  }
}

async function watchSeed(argv: string[]): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { scope: { type: "string", default: "fiscal" }, "max-pages": { type: "string", default: "2" } } });
  const specs = watchedActsInScope(values.scope!);
  if (!specs.length) {
    console.error(`Unknown scope "${values.scope}"`);
    return 64;
  }
  const config = loadConfig();
  const maxPages = Math.min(Number(values["max-pages"]), config.JUST_RO_MAX_PAGES_PER_JOB);
  const ok = await watchImport(values.scope!, specs.flatMap((s) => s.seeds.map((q) => ({ ...q }))), maxPages, "cli:watch-seed");
  const db = createPrismaClient(config.DATABASE_URL);
  try {
    let missing = 0;
    for (const spec of specs) {
      const records = await resolveWatchedRecords(db, spec);
      console.log(`${spec.commonName} (${spec.citation}): ${records.length ? records.map((r) => `${r.slug} [${r.validationStatus}]`).join(", ") : "NOT FOUND"}`);
      if (!records.length) missing++;
    }
    return ok && !missing ? 0 : 1;
  } finally {
    await db.$disconnect();
  }
}

async function watchSync(argv: string[]): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { scope: { type: "string", default: "fiscal" }, "dry-run": { type: "boolean", default: false } } });
  const queries = watchSearches(values.scope!, new Date());
  if (!queries.length) {
    console.error(`Unknown scope "${values.scope}"`);
    return 64;
  }
  const config = loadConfig();
  if (values["dry-run"]) {
    for (const q of queries) console.log(JSON.stringify(q));
    console.log(`${queries.length} search(es), up to ${config.WATCH_MAX_PAGES_PER_QUERY} page(s) each`);
    return 0;
  }
  return (await watchImport(values.scope!, queries.map((q) => ({ ...q })), config.WATCH_MAX_PAGES_PER_QUERY, "cli:watch-sync")) ? 0 : 1;
}

async function watchClassify(argv: string[]): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { all: { type: "boolean", default: false }, limit: { type: "string" } } });
  const config = loadConfig();
  const db = createPrismaClient(config.DATABASE_URL);
  try {
    const summary = await classifyWatchedActs(db, { logger: cliLogger(config), all: values.all ?? false, ...(values.limit ? { limit: Number(values.limit) } : {}) });
    console.log(JSON.stringify(summary));
    return 0;
  } finally {
    await db.$disconnect();
  }
}

async function consolidatedSync(argv: string[]): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { code: { type: "string" }, "max-history": { type: "string", default: "3" } } });
  const maxHistoryPages = Number(values["max-history"]);
  if (!Number.isInteger(maxHistoryPages) || maxHistoryPages < 0 || maxHistoryPages > 400) {
    console.error("--max-history must be an integer between 0 and 400");
    return 64;
  }
  const config = loadConfig();
  const db = createPrismaClient(config.DATABASE_URL);
  try {
    const summary = await syncConsolidatedForms({
      db,
      client: createDocumentPageClient(config),
      maxHistoryPages,
      logger: cliLogger(config),
      ...(values.code ? { watchKey: values.code } : {}),
    });
    console.log(JSON.stringify(summary, null, 2));
    return summary.codes.some((c) => c.status === "failed") ? 1 : 0;
  } finally {
    await db.$disconnect();
  }
}

async function moLatest(): Promise<number> {
  const config = loadConfig();
  const db = createPrismaClient(config.DATABASE_URL);
  try {
    const summary = await runMoLatestCheck({ db, client: createMoClient(config), logger: cliLogger(config), triggeredBy: "cli:mo-latest" });
    console.log(JSON.stringify(summary, null, 2));
    return summary.status === "SUCCEEDED" ? 0 : 1;
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    return 1;
  } finally {
    await db.$disconnect();
  }
}

async function notifyEmail(argv: string[]): Promise<number> {
  const { values } = parseArgs({ args: argv, options: { "dry-run": { type: "boolean", default: false } } });
  const config = loadConfig();
  const dryRun = values["dry-run"] ?? false;
  const send = createNotificationSender(config);
  if (!send && !dryRun) {
    console.error("SMTP_URL is not set; use --dry-run to see what would be sent.");
    return 1;
  }
  const db = createPrismaClient(config.DATABASE_URL);
  try {
    const summary = await deliverNotificationEmails(db, send ?? (async () => undefined), { webUrl: config.WEB_URL, logger: cliLogger(config), dryRun });
    for (const e of summary.preview ?? []) console.log(`To: ${e.to}\nSubject: ${e.subject}\n\n${e.text}\n${"=".repeat(60)}`);
    const { preview: _p, ...counts } = summary;
    console.log(JSON.stringify(counts, null, 2));
    return summary.failed ? 1 : 0;
  } finally {
    await db.$disconnect();
  }
}

async function run(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);
  switch (command) {
    case "probe": {
      const { values } = parseArgs({ args: rest, options: { "save-dir": { type: "string", default: "probe-output" } } });
      return probe(resolve(process.cwd(), values["save-dir"]));
    }
    case "import-fixture":
      return importFixture();
    case "import-search":
      return importSearch(rest);
    case "consolidated-sync":
      return consolidatedSync(rest);
    case "reprocess":
      return reprocess(rest);
    case "search-reindex": {
      const { values } = parseArgs({ args: rest, options: { all: { type: "boolean", default: false } } });
      return searchReindex(values.all ?? false);
    }
    case "relations-rebuild":
      return relationsRebuild();
    case "measure-year":
      return measureYear(rest);
    case "watch-seed":
      return watchSeed(rest);
    case "watch-sync":
      return watchSync(rest);
    case "watch-classify":
      return watchClassify(rest);
    case "mo-latest":
      return moLatest();
    case "notify-email":
      return notifyEmail(rest);
    default:
      console.log(USAGE);
      return command ? 64 : 0;
  }
}

run().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(err);
    process.exit(1);
  },
);

import { randomUUID } from "node:crypto";
import {
  createImportJob,
  createReprocessJob,
  DERIVATION_VERSION,
  FixtureSoapProvider,
  SourceAccessDeniedError,
  SourceUnavailableError,
  type LegislativeProvider,
  type OutgoingEmail,
} from "@lege/core";
import type { Db } from "@lege/db";
import { Queue, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createIngestProcessor, createMaintenanceProcessor, moveToDeadLetter, type ProcessorDeps } from "../../src/processors.js";
import { resetDb, stubLogger, syntheticAct, syntheticSearchResponse, TEST_REDIS_URL, testDb } from "../helpers.js";

const QUERY = { title: "TEST sintetic" };
let db: Db;
let redis: Redis;
const cleanups: Array<() => Promise<unknown>> = [];

beforeAll(() => {
  db = testDb();
  redis = new Redis(TEST_REDIS_URL, { maxRetriesPerRequest: null });
});
afterAll(async () => {
  await db.$disconnect();
  redis.disconnect();
});
beforeEach(() => resetDb(db));
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function fixtureProvider(ids: number[]) {
  return new FixtureSoapProvider("fixture:worker-test", "Worker test fixture (SYNTHETIC)", [
    { body: syntheticSearchResponse(ids.map((id) => syntheticAct(id))) },
  ]);
}

function deps(provider: LegislativeProvider, staleAfterHours = 24): ProcessorDeps {
  return { db, logger: stubLogger, providerFor: () => provider, maxPagesPerJob: 5, staleAfterHours };
}

function newQueue(prefix: string): Queue {
  const q = new Queue(`${prefix}-${randomUUID()}`, { connection: redis });
  cleanups.push(async () => {
    await q.obliterate({ force: true });
    await q.close();
  });
  return q;
}

function newWorker(queue: Queue, processor: (job: Job) => Promise<unknown>): Worker {
  const w = new Worker(queue.name, processor, { connection: redis.duplicate({ maxRetriesPerRequest: null }) });
  cleanups.push(() => w.close());
  return w;
}

function once(worker: Worker, event: "completed" | "failed"): Promise<Job> {
  return new Promise((resolve) => worker.once(event as "completed", (job: Job) => resolve(job)));
}

async function startImport(provider: LegislativeProvider) {
  const importJobId = await createImportJob(db, provider, { kind: "MANUAL", params: { query: QUERY, maxPages: 1 }, triggeredBy: "test" });
  return { importJobId, data: { importJobId, providerCode: provider.code, query: QUERY, maxPages: 1 } };
}

describe("ingest processor", () => {
  it("imports fixture records and records the queue job id", async () => {
    const provider = fixtureProvider([1001, 1002, 1003]);
    const queue = newQueue("test-ingest");
    const { importJobId, data } = await startImport(provider);
    const worker = newWorker(queue, createIngestProcessor(deps(provider)));
    const done = once(worker, "completed");
    const job = await queue.add("search-import", data, { jobId: importJobId });
    await done;

    const row = await db.importJob.findUniqueOrThrow({ where: { id: importJobId } });
    expect(row.status).toBe("SUCCEEDED");
    expect(row.queueJobId).toBe(job.id);
    expect(await db.legalAct.count()).toBe(3);
  });

  it("fails once without retrying on a non-retryable error and dead-letters it", async () => {
    const provider = new FixtureSoapProvider("fixture:worker-test", "denied (SYNTHETIC)", () => new SourceAccessDeniedError("HTTP 403", 403));
    const queue = newQueue("test-ingest");
    const dlq = newQueue("test-dlq");
    const { importJobId, data } = await startImport(provider);
    const d = deps(provider);
    const worker = newWorker(queue, createIngestProcessor(d));
    worker.on("failed", (job, err) => void moveToDeadLetter({ db, dlq, logger: stubLogger }, job, err));
    const failed = once(worker, "failed");
    await queue.add("search-import", data, { jobId: importJobId, attempts: 3, backoff: { type: "fixed", delay: 10 } });
    const job = await failed;
    await expect.poll(() => dlq.getJobCountByTypes("waiting"), { timeout: 10_000 }).toBe(1);

    expect(job.attemptsMade).toBe(1);
    expect(provider.calls.length).toBe(1);
    const [dead] = await dlq.getJobs(["waiting"]);
    expect(dead?.data.originalJobId).toBe(importJobId);
    expect(dead?.data.failedReason).toContain("SOURCE_ACCESS_DENIED");
    expect(await dlq.getJobCountByTypes("waiting", "delayed", "active")).toBe(1);

    const row = await db.importJob.findUniqueOrThrow({ where: { id: importJobId } });
    expect(row.status).toBe("FAILED");
    expect(row.errorCode).toBe("SOURCE_ACCESS_DENIED");
    await expect.poll(() => db.syncLog.count({ where: { importJobId, event: "job.dead_lettered" } })).toBe(1);
  });

  it("retries a retryable error with resume and leaves the dead-letter queue empty", async () => {
    const body = syntheticSearchResponse([syntheticAct(2001)]);
    let n = 0;
    const provider = new FixtureSoapProvider("fixture:worker-test", "flaky (SYNTHETIC)", () =>
      ++n === 1 ? new SourceUnavailableError("HTTP 503", 503) : { body },
    );
    const queue = newQueue("test-ingest");
    const dlq = newQueue("test-dlq");
    const { importJobId, data } = await startImport(provider);
    const resumeFlags: boolean[] = [];
    const inner = createIngestProcessor(deps(provider));
    const worker = newWorker(queue, (job) => {
      resumeFlags.push(job.attemptsMade > 0);
      return inner(job);
    });
    worker.on("failed", (job, err) => void moveToDeadLetter({ db, dlq, logger: stubLogger }, job, err));
    const done = once(worker, "completed");
    await queue.add("search-import", data, { jobId: importJobId, attempts: 3, backoff: { type: "fixed", delay: 10 } });
    const job = await done;

    expect(job.attemptsMade).toBe(2);
    expect(resumeFlags).toEqual([false, true]);
    expect(provider.calls.map((c) => c.page)).toEqual([1, 1]);
    expect(await dlq.getJobCountByTypes("waiting", "delayed", "active")).toBe(0);
    const row = await db.importJob.findUniqueOrThrow({ where: { id: importJobId } });
    expect(row.status).toBe("SUCCEEDED");
    expect(row.attempts).toBe(2);
    expect(await db.legalAct.count()).toBe(1);
  });
});

describe("ingest processor resume flag", () => {
  it("continues from the checkpoint on a first attempt when data.resume is true", async () => {
    const provider = new FixtureSoapProvider(
      "fixture:worker-test",
      "paged (SYNTHETIC)",
      (_query, page) => ({ body: syntheticSearchResponse(page === 1 ? [syntheticAct(4001), syntheticAct(4002)] : [syntheticAct(4003)]) }),
      2,
    );
    const { importJobId, data } = await startImport(provider);
    const processor = createIngestProcessor(deps(provider));
    const fakeJob = (extra: object) => ({ id: importJobId, name: "search-import", attemptsMade: 0, data: { ...data, ...extra } }) as unknown as Job;

    await processor(fakeJob({}));
    expect(provider.calls.map((c) => c.page)).toEqual([1]);

    await processor(fakeJob({ resume: true }));
    expect(provider.calls.map((c) => c.page)).toEqual([1, 2]);
    expect(await db.legalAct.count()).toBe(3);
  });

  it("restarts at page 1 on a first attempt without the flag", async () => {
    const provider = new FixtureSoapProvider(
      "fixture:worker-test",
      "paged (SYNTHETIC)",
      () => ({ body: syntheticSearchResponse([syntheticAct(4001), syntheticAct(4002)]) }),
      2,
    );
    const { importJobId, data } = await startImport(provider);
    const processor = createIngestProcessor(deps(provider));
    const fakeJob = { id: importJobId, name: "search-import", attemptsMade: 0, data } as unknown as Job;

    await processor(fakeJob);
    await processor(fakeJob);
    expect(provider.calls.map((c) => c.page)).toEqual([1, 1]);
  });
});

describe("maintenance processor", () => {
  it("reprocess job rebuilds an outdated derivation", async () => {
    const provider = fixtureProvider([5001]);
    const { importJobId, data } = await startImport(provider);
    await createIngestProcessor(deps(provider))({ id: importJobId, name: "search-import", attemptsMade: 0, data } as unknown as Job);

    const source = await db.legislativeSource.findUniqueOrThrow({ where: { code: provider.code } });
    const version = await db.legalActVersion.findFirstOrThrow({ where: { legalAct: { sourceId: source.id } } });
    const legacy = await db.derivation.create({
      data: { legalActVersionId: version.id, parserVersion: 1, checkedParserVersion: 1, outputHash: "0".repeat(64), origin: "migration" },
    });
    await db.legalActVersion.update({ where: { id: version.id }, data: { currentDerivationId: legacy.id } });

    const reprocessJobId = await createReprocessJob(db, { sourceId: source.id, params: {}, triggeredBy: "test" });
    const processor = createMaintenanceProcessor({ ...deps(provider), providerCodes: [] });
    await processor({ id: reprocessJobId, name: "reprocess", attemptsMade: 0, data: { importJobId: reprocessJobId, sourceId: source.id } } as unknown as Job);

    const after = await db.legalActVersion.findUniqueOrThrow({ where: { id: version.id } });
    expect(after.currentDerivationId).not.toBe(legacy.id);
    const rebuilt = await db.derivation.findUniqueOrThrow({ where: { id: after.currentDerivationId! } });
    expect(rebuilt.parserVersion).toBe(DERIVATION_VERSION);
    const row = await db.importJob.findUniqueOrThrow({ where: { id: reprocessJobId } });
    expect(row.status).toBe("SUCCEEDED");
    expect(row.derivationsCreated).toBe(1);
  });


  it("freshness job flags unverified acts as POTENTIALLY_OUTDATED when the cutoff lies in the future", async () => {
    const provider = fixtureProvider([3001, 3002]);
    const { importJobId, data } = await startImport(provider);
    const ingestQueue = newQueue("test-ingest");
    const ingestWorker = newWorker(ingestQueue, createIngestProcessor(deps(provider)));
    const ingested = once(ingestWorker, "completed");
    await ingestQueue.add("search-import", data, { jobId: importJobId });
    await ingested;
    expect(await db.legalAct.count({ where: { validationStatus: "PENDING" } })).toBe(2);

    const queue = newQueue("test-maint");
    const worker = newWorker(queue, createMaintenanceProcessor({ ...deps(provider, -1), providerCodes: [] }));
    const done = new Promise<{ flagged: number }>((resolve) => worker.once("completed", (_j, result) => resolve(result as { flagged: number })));
    await queue.add("freshness", {});
    expect((await done).flagged).toBe(2);
    expect(await db.legalAct.count({ where: { validationStatus: "POTENTIALLY_OUTDATED" } })).toBe(2);
  });

  it("notify-email emails pending notifications once, and refuses to run without a sender", async () => {
    const provider = fixtureProvider([]);
    const user = await db.user.create({ data: { email: "ana@example.ro", emailVerified: new Date() } });
    await db.notification.create({ data: { userId: user.id, kind: "act.new_version", payload: { slug: "x", title: "Legea X", reason: "source" } } });
    const sent: OutgoingEmail[] = [];
    const processor = createMaintenanceProcessor({
      ...deps(provider),
      providerCodes: [],
      webUrl: "https://lege.example",
      sendEmail: async (e) => void sent.push(e),
    });
    const job = { id: "n1", name: "notify-email", attemptsMade: 0, data: {} } as unknown as Job;
    expect(await processor(job)).toMatchObject({ emailed: 1, notifications: 1 });
    expect(await processor(job)).toMatchObject({ emailed: 0 });
    expect(sent.map((e) => e.to)).toEqual(["ana@example.ro"]);

    const noSmtp = createMaintenanceProcessor({ ...deps(provider), providerCodes: [], webUrl: "https://lege.example", sendEmail: null });
    await expect(noSmtp(job)).rejects.toThrow(/SMTP_URL/);
  });
});

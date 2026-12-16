import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { DERIVATION_VERSION } from "@lege/core";
import { expect, test } from "@playwright/test";
import { Queue } from "bullmq";
import pg from "pg";
import { z } from "zod";
import { TEST_DATABASE_URL } from "../../playwright.config";
import { AdminOverview, ErrorBody, ReprocessResponse } from "./schemas";

function adminToken(): string {
  const fromEnv = process.env["ADMIN_API_TOKEN"];
  if (fromEnv) return fromEnv;
  const m = /^ADMIN_API_TOKEN=(.*)$/m.exec(readFileSync(resolve(__dirname, "../../../../.env"), "utf8"));
  return (m?.[1] ?? "").trim().replace(/^["']|["']$/g, "");
}

const auth = { Authorization: `Bearer ${adminToken()}` };

test.describe("authentication", () => {
  test("missing token is 401 UNAUTHORIZED", async ({ request }) => {
    const res = await request.get("/v1/admin/overview");
    expect(res.status()).toBe(401);
    expect(await res.json()).toEqual({ error: "UNAUTHORIZED" });
  });

  test("wrong token is 401", async ({ request }) => {
    const res = await request.get("/v1/admin/overview", { headers: { Authorization: "Bearer wrong-token" } });
    expect(res.status()).toBe(401);
    expect(ErrorBody.parse(await res.json()).error).toBe("UNAUTHORIZED");
  });
});

test("reprocess without a token is 401", async ({ request }) => {
  const res = await request.post("/v1/admin/reprocess", { data: {} });
  expect(res.status()).toBe(401);
  expect(await res.json()).toEqual({ error: "UNAUTHORIZED" });
});

test.describe("with a valid token", () => {
  test("overview matches schema", async ({ request }) => {
    const res = await request.get("/v1/admin/overview", { headers: auth });
    expect(res.status()).toBe(200);
    const body = AdminOverview.parse(await res.json());
    expect(body.totals.acts).toBeGreaterThanOrEqual(10);
    expect(body.derivations).toEqual({ parserVersion: DERIVATION_VERSION, outdatedVersions: 0 });
  });

  test("import-jobs contains the seed job", async ({ request }) => {
    const res = await request.get("/v1/admin/import-jobs", { headers: auth });
    expect(res.status()).toBe(200);
    const jobs = z.array(z.object({ id: z.string(), status: z.string(), triggeredBy: z.string(), source: z.object({ code: z.string() }) }).passthrough()).parse(await res.json());
    const seed = jobs.find((j) => j.triggeredBy === "playwright-seed");
    expect(seed?.status).toBe("SUCCEEDED");
    expect(seed?.source.code).toBe("fixture:just-ro-2026-12-06");
  });

  test("review-tasks is an array", async ({ request }) => {
    const res = await request.get("/v1/admin/review-tasks", { headers: auth });
    expect(res.status()).toBe(200);
    expect(Array.isArray(await res.json())).toBe(true);
  });

  for (const [name, data] of [["empty body", {}], ["unknown keys", { query: { title: "abc" }, bogus: 1 }], ["unknown query keys", { query: { bogus: "abc" } }]] as const) {
    test(`sync rejects ${name}`, async ({ request }) => {
      const res = await request.post("/v1/admin/sync", { headers: auth, data });
      expect(res.status()).toBe(400);
      expect(ErrorBody.parse(await res.json()).error).toBe("VALIDATION_FAILED");
    });
  }

  test("retrying an unknown import job is 404", async ({ request }) => {
    const res = await request.post(`/v1/admin/import-jobs/${randomUUID()}/retry`, { headers: auth });
    expect(res.status()).toBe(404);
    expect(ErrorBody.parse(await res.json()).error).toBe("IMPORT_JOB_NOT_FOUND");
  });
});

test.describe("reprocess", () => {
  for (const [name, data] of [
    ["an unknown key", { bogus: 1 }],
    ["limit 0", { limit: 0 }],
    ["limit above 10000", { limit: 10_001 }],
    ["an empty actIds", { actIds: [] }],
    ["a non-uuid act id", { actIds: ["nope"] }],
  ] as const) {
    test(`rejects ${name}`, async ({ request }) => {
      const res = await request.post("/v1/admin/reprocess", { headers: auth, data });
      expect(res.status()).toBe(400);
      expect(ErrorBody.parse(await res.json()).error).toBe("VALIDATION_FAILED");
    });
  }

  test("an unknown act id is 404 ACT_NOT_FOUND", async ({ request }) => {
    const res = await request.post("/v1/admin/reprocess", { headers: auth, data: { actIds: [randomUUID()] } });
    expect(res.status()).toBe(404);
    expect(ErrorBody.parse(await res.json()).error).toBe("ACT_NOT_FOUND");
  });

  test("queues nothing when no version is outdated", async ({ request }) => {
    const res = await request.post("/v1/admin/reprocess", { headers: auth, data: {} });
    expect(res.status()).toBe(202);
    expect(ReprocessResponse.parse(await res.json())).toEqual({ parserVersion: DERIVATION_VERSION, jobs: [] });
  });

  test.describe("with an outdated version", () => {
    let client: pg.Client;
    let versionId = "";
    let actId = "";
    let originalDerivationId = "";
    let legacyId = "";
    const importJobIds: string[] = [];

    test.beforeAll(async () => {
      client = new pg.Client({ connectionString: TEST_DATABASE_URL });
      await client.connect();
      const row = await client.query<{ id: string; legal_act_id: string; current_derivation_id: string }>(
        'SELECT "id", "legalActId" AS legal_act_id, "currentDerivationId" AS current_derivation_id FROM "LegalActVersion" WHERE "currentDerivationId" IS NOT NULL ORDER BY "id" LIMIT 1',
      );
      versionId = row.rows[0]!.id;
      actId = row.rows[0]!.legal_act_id;
      originalDerivationId = row.rows[0]!.current_derivation_id;
      const legacy = await client.query<{ id: string }>(
        `INSERT INTO "Derivation" ("id", "legalActVersionId", "parserVersion", "checkedParserVersion", "outputHash", "origin")
         VALUES (gen_random_uuid(), $1, 1, 1, $2, 'migration') RETURNING "id"`,
        [versionId, "0".repeat(64)],
      );
      legacyId = legacy.rows[0]!.id;
      await client.query('UPDATE "LegalActVersion" SET "currentDerivationId" = $1 WHERE "id" = $2', [legacyId, versionId]);
    });

    test.afterAll(async () => {
      await client.query('UPDATE "LegalActVersion" SET "currentDerivationId" = $1 WHERE "id" = $2', [originalDerivationId, versionId]);
      if (importJobIds.length) {
        await client.query('DELETE FROM "AuditLog" WHERE "action" = \'reprocess.queued\' AND "targetId" = ANY($1::text[])', [importJobIds]);
        await client.query('DELETE FROM "ImportJob" WHERE "id" = ANY($1::uuid[])', [importJobIds]);
      }
      await client.end();
      const queue = new Queue("maintenance", { connection: { url: process.env["REDIS_URL"] ?? "redis://localhost:6379" } });
      for (const id of importJobIds) await queue.remove(id);
      await queue.close();
    });

    test("overview counts it and a reprocess request queues one audited job", async ({ request }) => {
      const overview = AdminOverview.parse(await (await request.get("/v1/admin/overview", { headers: auth })).json());
      expect(overview.derivations.outdatedVersions).toBe(1);

      const res = await request.post("/v1/admin/reprocess", { headers: auth, data: { actIds: [actId], limit: 5, dryRun: true } });
      expect(res.status()).toBe(202);
      const body = ReprocessResponse.parse(await res.json());
      expect(body.parserVersion).toBe(DERIVATION_VERSION);
      expect(body.jobs).toHaveLength(1);
      const job = body.jobs[0]!;
      importJobIds.push(job.importJobId);
      expect(job.outdatedVersions).toBe(1);

      const importJob = await client.query<{ kind: string; source_id: string; params: Record<string, unknown> }>(
        'SELECT "kind", "sourceId" AS source_id, "params" FROM "ImportJob" WHERE "id" = $1',
        [job.importJobId],
      );
      expect(importJob.rows[0]).toMatchObject({ kind: "REPROCESS", source_id: job.sourceId, params: { legalActIds: [actId], limit: 5, dryRun: true } });

      const audit = await client.query('SELECT "details" FROM "AuditLog" WHERE "action" = \'reprocess.queued\' AND "targetId" = $1', [job.importJobId]);
      expect(audit.rowCount).toBe(1);
    });
  });
});

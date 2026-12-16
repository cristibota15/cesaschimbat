import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type APIRequestContext } from "@playwright/test";
import pg from "pg";
import { TEST_DATABASE_URL } from "../../playwright.config";
import { AcceptResponse, ActDetail, ClosedReviewTask, CorrectionResponse, ErrorBody, ReviewTaskDetail, SourceText } from "./schemas";

function adminToken(): string {
  const fromEnv = process.env["ADMIN_API_TOKEN"];
  if (fromEnv) return fromEnv;
  const m = /^ADMIN_API_TOKEN=(.*)$/m.exec(readFileSync(resolve(__dirname, "../../../../.env"), "utf8"));
  return (m?.[1] ?? "").trim().replace(/^["']|["']$/g, "");
}

const auth = { Authorization: `Bearer ${adminToken()}` };
const reviewer = () => `Tester ${randomUUID().slice(0, 8)}`;
const note = "Checked against the official text.";

function countOf(text: string, needle: string): number {
  let n = 0;
  for (let i = text.indexOf(needle); i !== -1; i = text.indexOf(needle, i + 1)) n++;
  return n;
}

function uniqueSlice(text: string, length: number): string {
  for (let start = Math.floor(text.length / 3); start + length < text.length; start += 7) {
    const slice = text.slice(start, start + length);
    if (slice.trim() === slice && countOf(text, slice) === 1) return slice;
  }
  throw new Error("no unique slice found");
}

function repeatedWord(text: string): string {
  const word = text.split(/\s+/).find((w) => w.length >= 3 && countOf(text, w) >= 2);
  if (!word) throw new Error("no repeated word found");
  return word;
}

// The act is picked so that no other spec asserts on it; the correction test restores its first version.
let client: pg.Client;
let actId = "";
let actSlug = "";
let currentVersionId = "";
const taskIds: string[] = [];
const reviewers: string[] = [];

async function insertTask(versionId: string | null = currentVersionId): Promise<string> {
  const row = await client.query<{ id: string }>(
    `INSERT INTO "ReviewTask" ("id", "kind", "legalActId", "payload", "updatedAt")
     VALUES (gen_random_uuid(), 'VALIDATION_FAILED', $1, $2::jsonb, now()) RETURNING "id"`,
    [actId, JSON.stringify(versionId ? { versionId } : {})],
  );
  taskIds.push(row.rows[0]!.id);
  return row.rows[0]!.id;
}

async function auditRows(action: string, actorLabel: string) {
  const res = await client.query<{ target_id: string }>('SELECT "targetId" AS target_id FROM "AuditLog" WHERE "action" = $1 AND "actorLabel" = $2', [action, actorLabel]);
  return res.rows;
}

test.beforeAll(async () => {
  client = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await client.connect();
  const row = await client.query<{ id: string; slug: string; current_version_id: string }>(
    `SELECT "id", "slug", "currentVersionId" AS current_version_id FROM "LegalAct"
     WHERE "currentVersionId" IS NOT NULL AND ("sourceUrl" IS NULL OR "sourceUrl" NOT LIKE '%/128647')
     ORDER BY "slug" DESC LIMIT 1`,
  );
  actId = row.rows[0]!.id;
  actSlug = row.rows[0]!.slug;
  currentVersionId = row.rows[0]!.current_version_id;
});

test.afterAll(async () => {
  await client.query('DELETE FROM "AuditLog" WHERE "actorLabel" = ANY($1::text[])', [reviewers.map((r) => `admin-token:${r}`)]);
  await client.query('DELETE FROM "ReviewTask" WHERE "id" = ANY($1::uuid[])', [taskIds]);
  await client.end();
});

const anyId = randomUUID();
const validBody = { note, reviewer: "Ana Pop" };
const endpoints = [
  ["GET", `/v1/admin/review-tasks/${anyId}`, undefined],
  ["POST", `/v1/admin/review-tasks/${anyId}/resolve`, validBody],
  ["POST", `/v1/admin/review-tasks/${anyId}/dismiss`, validBody],
  ["GET", `/v1/admin/acts/${anyId}/versions/1/source-text`, undefined],
  ["POST", `/v1/admin/acts/${anyId}/versions/1/accept`, validBody],
  ["POST", `/v1/admin/acts/${anyId}/corrections`, { edits: [{ find: "a", replace: "b" }], reason: "A long enough reason", reviewer: "Ana Pop" }],
] as const;

test.describe("authentication", () => {
  for (const [method, url, data] of endpoints) {
    test(`${method} ${url.replace(anyId, ":id")} without a token is 401`, async ({ request }) => {
      const res = await request.fetch(url, { method, ...(data ? { data } : {}) });
      expect(res.status()).toBe(401);
      expect(await res.json()).toEqual({ error: "UNAUTHORIZED" });
    });
  }
});

test.describe("validation", () => {
  const post = (request: APIRequestContext, url: string, data: unknown) => request.post(url, { headers: auth, data });
  const expectInvalid = async (res: Awaited<ReturnType<typeof post>>) => {
    expect(res.status()).toBe(400);
    expect(ErrorBody.parse(await res.json()).error).toBe("VALIDATION_FAILED");
  };

  test("an unknown body key is 400", async ({ request }) => {
    await expectInvalid(await post(request, `/v1/admin/review-tasks/${anyId}/resolve`, { ...validBody, bogus: 1 }));
    await expectInvalid(await post(request, `/v1/admin/acts/${anyId}/versions/1/accept`, { ...validBody, bogus: 1 }));
  });

  test("a missing reviewer is 400", async ({ request }) => {
    await expectInvalid(await post(request, `/v1/admin/review-tasks/${anyId}/dismiss`, { note }));
    await expectInvalid(await post(request, `/v1/admin/acts/${anyId}/versions/1/accept`, { note }));
  });

  test("a too short note is 400", async ({ request }) => {
    await expectInvalid(await post(request, `/v1/admin/review-tasks/${anyId}/resolve`, { note: "no", reviewer: "Ana Pop" }));
  });

  test("a non-uuid id is 400", async ({ request }) => {
    await expectInvalid(await request.get("/v1/admin/review-tasks/nope", { headers: auth }));
    await expectInvalid(await post(request, "/v1/admin/review-tasks/nope/resolve", validBody));
    await expectInvalid(await request.get("/v1/admin/acts/nope/versions/1/source-text", { headers: auth }));
    await expectInvalid(await post(request, "/v1/admin/acts/nope/corrections", { edits: [{ find: "a", replace: "b" }], reason: "A long enough reason", reviewer: "Ana Pop" }));
  });

  test("a non-numeric or zero sequence is 400", async ({ request }) => {
    await expectInvalid(await request.get(`/v1/admin/acts/${anyId}/versions/abc/source-text`, { headers: auth }));
    await expectInvalid(await post(request, `/v1/admin/acts/${anyId}/versions/0/accept`, validBody));
  });

  test("empty edits is 400", async ({ request }) => {
    await expectInvalid(await post(request, `/v1/admin/acts/${anyId}/corrections`, { edits: [], reason: "A long enough reason", reviewer: "Ana Pop" }));
  });

  test("an empty find or a short reason is 400", async ({ request }) => {
    await expectInvalid(await post(request, `/v1/admin/acts/${anyId}/corrections`, { edits: [{ find: "", replace: "b" }], reason: "A long enough reason", reviewer: "Ana Pop" }));
    await expectInvalid(await post(request, `/v1/admin/acts/${anyId}/corrections`, { edits: [{ find: "a", replace: "b" }], reason: "short", reviewer: "Ana Pop" }));
  });
});

test.describe("task detail", () => {
  test("unknown task is 404 REVIEW_TASK_NOT_FOUND", async ({ request }) => {
    const res = await request.get(`/v1/admin/review-tasks/${randomUUID()}`, { headers: auth });
    expect(res.status()).toBe(404);
    expect(ErrorBody.parse(await res.json()).error).toBe("REVIEW_TASK_NOT_FOUND");
  });

  test("returns the task, its act and the current version as evidence", async ({ request }) => {
    const id = await insertTask();
    const res = await request.get(`/v1/admin/review-tasks/${id}`, { headers: auth });
    expect(res.status()).toBe(200);
    const body = ReviewTaskDetail.parse(await res.json());
    expect(body.task.id).toBe(id);
    expect(body.act?.id).toBe(actId);
    expect(body.versions).toHaveLength(1);
    expect(body.versions[0]).toMatchObject({ id: currentVersionId, isCurrent: true });
  });

  test("a task without version references has no evidence", async ({ request }) => {
    const id = await insertTask(null);
    const body = ReviewTaskDetail.parse(await (await request.get(`/v1/admin/review-tasks/${id}`, { headers: auth })).json());
    expect(body.versions).toEqual([]);
  });
});

test.describe("closing tasks", () => {
  test("resolve closes once, then 409 REVIEW_TASK_CLOSED, and is audited", async ({ request }) => {
    const id = await insertTask();
    const name = reviewer();
    reviewers.push(name);
    const first = await request.post(`/v1/admin/review-tasks/${id}/resolve`, { headers: auth, data: { note, reviewer: name } });
    expect(first.status()).toBe(200);
    expect(ClosedReviewTask.parse(await first.json())).toMatchObject({ id, status: "RESOLVED", legalActId: actId });

    const again = await request.post(`/v1/admin/review-tasks/${id}/resolve`, { headers: auth, data: { note, reviewer: name } });
    expect(again.status()).toBe(409);
    expect(ErrorBody.parse(await again.json()).error).toBe("REVIEW_TASK_CLOSED");

    expect(await auditRows("review_task.resolved", `admin-token:${name}`)).toEqual([{ target_id: id }]);
    const stored = await client.query('SELECT "status", "resolution", "resolvedByLabel" FROM "ReviewTask" WHERE "id" = $1', [id]);
    expect(stored.rows[0]).toEqual({ status: "RESOLVED", resolution: note, resolvedByLabel: `admin-token:${name}` });
  });

  test("dismiss sets DISMISSED and is audited", async ({ request }) => {
    const id = await insertTask();
    const name = reviewer();
    reviewers.push(name);
    const res = await request.post(`/v1/admin/review-tasks/${id}/dismiss`, { headers: auth, data: { note, reviewer: name } });
    expect(res.status()).toBe(200);
    expect(ClosedReviewTask.parse(await res.json()).status).toBe("DISMISSED");
    expect(await auditRows("review_task.dismissed", `admin-token:${name}`)).toEqual([{ target_id: id }]);
  });

  test("an unknown task is 404 REVIEW_TASK_NOT_FOUND", async ({ request }) => {
    const res = await request.post(`/v1/admin/review-tasks/${randomUUID()}/dismiss`, { headers: auth, data: validBody });
    expect(res.status()).toBe(404);
    expect(ErrorBody.parse(await res.json()).error).toBe("REVIEW_TASK_NOT_FOUND");
  });
});

test.describe("source text", () => {
  test("returns the stored text of the current sequence", async ({ request }) => {
    const res = await request.get(`/v1/admin/acts/${actId}/versions/1/source-text`, { headers: auth });
    expect(res.status()).toBe(200);
    const body = SourceText.parse(await res.json());
    expect(body).toMatchObject({ id: currentVersionId, sequence: 1 });
  });

  test("a non-existent sequence is 404 VERSION_NOT_FOUND", async ({ request }) => {
    const res = await request.get(`/v1/admin/acts/${actId}/versions/999/source-text`, { headers: auth });
    expect(res.status()).toBe(404);
    expect(ErrorBody.parse(await res.json()).error).toBe("VERSION_NOT_FOUND");
  });
});

test.describe("accept", () => {
  test("the current version is 409 VERSION_ALREADY_CURRENT", async ({ request }) => {
    const res = await request.post(`/v1/admin/acts/${actId}/versions/1/accept`, { headers: auth, data: validBody });
    expect(res.status()).toBe(409);
    expect(ErrorBody.parse(await res.json()).error).toBe("VERSION_ALREADY_CURRENT");
  });

  test("an unknown sequence is 404 VERSION_NOT_FOUND", async ({ request }) => {
    const res = await request.post(`/v1/admin/acts/${actId}/versions/999/accept`, { headers: auth, data: validBody });
    expect(res.status()).toBe(404);
    expect(ErrorBody.parse(await res.json()).error).toBe("VERSION_NOT_FOUND");
  });

  test("an unknown act is 404 ACT_NOT_FOUND", async ({ request }) => {
    const res = await request.post(`/v1/admin/acts/${randomUUID()}/versions/1/accept`, { headers: auth, data: validBody });
    expect(res.status()).toBe(404);
    expect(ErrorBody.parse(await res.json()).error).toBe("ACT_NOT_FOUND");
  });
});

test.describe("manual correction flow", () => {
  test.describe.configure({ mode: "serial" });
  let text = "";
  let corrected = false;

  test.afterAll(async ({ playwright }) => {
    if (!corrected) return;
    const ctx = await playwright.request.newContext({ baseURL: process.env["API_BASE_URL"] ?? "http://localhost:4100", extraHTTPHeaders: auth });
    const res = await ctx.post(`/v1/admin/acts/${actId}/versions/1/accept`, { data: { note: "Restore the original text after the test.", reviewer: "Playwright" } });
    reviewers.push("Playwright");
    expect(res.status()).toBe(200);
    expect(AcceptResponse.parse(await res.json())).toMatchObject({ legalActId: actId, versionId: currentVersionId, sequence: 1 });
    await ctx.dispose();
  });

  test("source text is readable", async ({ request }) => {
    text = SourceText.parse(await (await request.get(`/v1/admin/acts/${actId}/versions/1/source-text`, { headers: auth })).json()).originalContent;
    expect(text.length).toBeGreaterThan(100);
  });

  test("a find that is absent is 422 EDIT_NOT_FOUND", async ({ request }) => {
    const find = `absent-${randomUUID()}`;
    expect(text).not.toContain(find);
    const res = await request.post(`/v1/admin/acts/${actId}/corrections`, { headers: auth, data: { edits: [{ find, replace: "x" }], reason: "Fix a typo in the text", reviewer: "Ana Pop" } });
    expect(res.status()).toBe(422);
    const body = ErrorBody.parse(await res.json());
    expect(body.error).toBe("EDIT_NOT_FOUND");
    expect(body["details"]).toEqual({ index: 0 });
  });

  test("a find that occurs twice is 422 EDIT_AMBIGUOUS", async ({ request }) => {
    const find = repeatedWord(text);
    expect(countOf(text, find)).toBeGreaterThanOrEqual(2);
    const res = await request.post(`/v1/admin/acts/${actId}/corrections`, { headers: auth, data: { edits: [{ find, replace: "x" }], reason: "Fix a typo in the text", reviewer: "Ana Pop" } });
    expect(res.status()).toBe(422);
    expect(ErrorBody.parse(await res.json()).error).toBe("EDIT_AMBIGUOUS");
  });

  test("a correction creates a current MANUAL_CORRECTION version", async ({ request }) => {
    const find = uniqueSlice(text, 30);
    const name = reviewer();
    reviewers.push(name);
    const res = await request.post(`/v1/admin/acts/${actId}/corrections`, {
      headers: auth,
      data: { edits: [{ find, replace: `${find} (corrected)` }], reason: "Fix a typo in the text", reviewer: name },
    });
    expect(res.status()).toBe(201);
    corrected = true;
    const body = CorrectionResponse.parse(await res.json());
    expect(body).toMatchObject({ legalActId: actId, sequence: 2, basedOnVersionId: currentVersionId });

    const act = ActDetail.parse(await (await request.get(`/v1/acts/${actSlug}`)).json());
    expect(act.currentVersion).toMatchObject({ sequence: 2, kind: "MANUAL_CORRECTION" });
    expect(act.isIndexable).toBe(false);

    const stored = SourceText.parse(await (await request.get(`/v1/admin/acts/${actId}/versions/2/source-text`, { headers: auth })).json());
    expect(stored).toMatchObject({ id: body.versionId, kind: "MANUAL_CORRECTION" });
    expect(stored.originalContent).toBe(text.replace(find, `${find} (corrected)`));

    expect(await auditRows("version.corrected", `admin-token:${name}`)).toEqual([{ target_id: actId }]);
  });
});

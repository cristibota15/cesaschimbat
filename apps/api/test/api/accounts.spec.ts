import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type PlaywrightWorkerArgs } from "@playwright/test";
import pg from "pg";
import { TEST_DATABASE_URL } from "../../playwright.config";
import {
  AccountExport,
  ActList,
  AlertList,
  BookmarkItem,
  BookmarkList,
  ClosedReviewTask,
  ErrorBody,
  MyPlanResponse,
  NotificationList,
  PlansResponse,
  RequestLinkResponse,
  ReviewTaskDetail,
  UserResponse,
  AdminOverview,
} from "./schemas";

const baseURL = process.env["API_BASE_URL"] ?? "http://localhost:4100";
const CSRF = { "x-lege-csrf": "1" };
const email = () => `pw-${randomUUID()}@example.test`;

let db: pg.Client;
const contexts: APIRequestContext[] = [];
const emails: string[] = [];

async function newCtx(playwright: PlaywrightWorkerArgs["playwright"], extra: Record<string, string> = CSRF): Promise<APIRequestContext> {
  const ctx = await playwright.request.newContext({ baseURL, extraHTTPHeaders: extra });
  contexts.push(ctx);
  return ctx;
}

async function requestToken(ctx: APIRequestContext, address: string): Promise<string> {
  const res = await ctx.post("/v1/auth/request-link", { data: { email: address } });
  expect(res.status()).toBe(202);
  const body = RequestLinkResponse.parse(await res.json());
  const token = new URL(body.devLink!).searchParams.get("token");
  expect(token).toBeTruthy();
  return token!;
}

async function signIn(playwright: PlaywrightWorkerArgs["playwright"], address = email()) {
  emails.push(address);
  const ctx = await newCtx(playwright);
  const token = await requestToken(ctx, address);
  const res = await ctx.post("/v1/auth/verify", { data: { token } });
  expect(res.status()).toBe(200);
  const { user } = UserResponse.parse(await res.json());
  return { ctx, user, email: address };
}

async function setRole(userId: string, role: "USER" | "EDITOR" | "ADMIN") {
  await db.query('UPDATE "User" SET "role" = $1::"UserRole" WHERE "id" = $2', [role, userId]);
}

test.beforeAll(async () => {
  db = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await db.connect();
});

test.afterAll(async () => {
  await db.query('DELETE FROM "AuditLog" WHERE "actorLabel" = ANY($1::text[])', [emails.map((e) => `user:${e}`)]);
  await db.query('DELETE FROM "ReviewTask" WHERE "resolvedByLabel" = ANY($1::text[])', [emails.map((e) => `user:${e}`)]);
  await db.end();
  await Promise.all(contexts.map((c) => c.dispose()));
});

test.describe("auth", () => {
  test("request-link rejects a malformed address with 400", async ({ playwright }) => {
    const ctx = await newCtx(playwright);
    const res = await ctx.post("/v1/auth/request-link", { data: { email: "not-an-email" } });
    expect(res.status()).toBe(400);
    expect(ErrorBody.parse(await res.json()).error).toBe("EMAIL_INVALID");
    const missing = await ctx.post("/v1/auth/request-link", { data: {} });
    expect(missing.status()).toBe(400);
    expect(ErrorBody.parse(await missing.json()).error).toBe("VALIDATION_FAILED");
  });

  test("request-link without the CSRF header is 403", async ({ playwright }) => {
    const ctx = await newCtx(playwright, {});
    const res = await ctx.post("/v1/auth/request-link", { data: { email: email() } });
    expect(res.status()).toBe(403);
    expect(await res.json()).toEqual({ error: "CSRF_HEADER_MISSING" });
  });

  test("verify with a garbage token is 400 TOKEN_INVALID", async ({ playwright }) => {
    const ctx = await newCtx(playwright);
    const res = await ctx.post("/v1/auth/verify", { data: { token: "x".repeat(43) } });
    expect(res.status()).toBe(400);
    expect(ErrorBody.parse(await res.json()).error).toBe("TOKEN_INVALID");
  });

  test("a link works once; the second use is TOKEN_USED", async ({ playwright }) => {
    const ctx = await newCtx(playwright);
    const address = email();
    emails.push(address);
    const token = await requestToken(ctx, address);
    const first = await ctx.post("/v1/auth/verify", { data: { token } });
    expect(first.status()).toBe(200);
    expect(UserResponse.parse(await first.json()).user).toMatchObject({ email: address, role: "USER" });
    const again = await ctx.post("/v1/auth/verify", { data: { token } });
    expect(again.status()).toBe(400);
    expect(ErrorBody.parse(await again.json()).error).toBe("TOKEN_USED");
  });

  test("GET /v1/me is 401 NOT_SIGNED_IN without a session", async ({ playwright }) => {
    const ctx = await newCtx(playwright);
    const res = await ctx.get("/v1/me");
    expect(res.status()).toBe(401);
    expect(await res.json()).toEqual({ error: "NOT_SIGNED_IN" });
  });

  test("sign in, read /v1/me, log out revokes the session", async ({ playwright }) => {
    const { ctx, user, email: address } = await signIn(playwright);
    expect(user.email).toBe(address);
    const me = UserResponse.parse(await (await ctx.get("/v1/me")).json());
    expect(me.user.id).toBe(user.id);

    const noCsrf = await (await newCtx(playwright, {})).post("/v1/auth/logout");
    expect(noCsrf.status()).toBe(403);

    const out = await ctx.post("/v1/auth/logout");
    expect(out.status()).toBe(204);
    const after = await ctx.get("/v1/me");
    expect(after.status()).toBe(401);
    expect(await after.json()).toEqual({ error: "NOT_SIGNED_IN" });
  });
});

test.describe("me", () => {
  test("profile, bookmarks, alerts, notifications, export and account deletion", async ({ playwright }) => {
    const { ctx, user, email: address } = await signIn(playwright);
    const bare = await playwright.request.newContext({ baseURL, storageState: await ctx.storageState() });
    contexts.push(bare);

    const acts = ActList.parse(await (await ctx.get("/v1/acts?pageSize=5")).json());
    const act = acts.items[0]!;

    // profile
    const patched = await ctx.patch("/v1/me", { data: { name: "  Ana Test " } });
    expect(patched.status()).toBe(200);
    expect(UserResponse.parse(await patched.json()).user.name).toBe("Ana Test");
    expect((await ctx.patch("/v1/me", { data: { name: "" } })).status()).toBe(400);

    // CSRF header is required on state changes with a valid session
    const csrfRes = await bare.patch("/v1/me", { data: { name: "Hacker" } });
    expect(csrfRes.status()).toBe(403);
    expect(await csrfRes.json()).toEqual({ error: "CSRF_HEADER_MISSING" });
    expect(UserResponse.parse(await (await ctx.get("/v1/me")).json()).user.name).toBe("Ana Test");

    // bookmarks
    const unknown = await ctx.put("/v1/me/bookmarks", { data: { actId: randomUUID() } });
    expect(unknown.status()).toBe(404);
    expect(ErrorBody.parse(await unknown.json()).error).toBe("ACT_NOT_FOUND");
    expect((await ctx.put("/v1/me/bookmarks", { data: { actId: act.id, bogus: 1 } })).status()).toBe(400);

    const saved = await ctx.put("/v1/me/bookmarks", { data: { actId: act.id, articleKey: "17", note: "de verificat" } });
    expect(saved.status()).toBe(200);
    const bookmark = BookmarkItem.parse(await saved.json());
    expect(bookmark).toMatchObject({ articleKey: "17", note: "de verificat", act: { id: act.id, slug: act.slug } });
    const list = BookmarkList.parse(await (await ctx.get("/v1/me/bookmarks")).json());
    expect(list.items.map((b) => b.id)).toEqual([bookmark.id]);

    // alerts
    const missingAlert = await ctx.put(`/v1/me/alerts/${randomUUID()}`);
    expect(missingAlert.status()).toBe(404);
    expect((await ctx.put(`/v1/me/alerts/${act.id}`)).status()).toBe(200);
    const alerts = AlertList.parse(await (await ctx.get("/v1/me/alerts")).json());
    expect(alerts.items.map((a) => a.act.id)).toEqual([act.id]);

    // notifications
    expect(NotificationList.parse(await (await ctx.get("/v1/me/notifications")).json())).toEqual({ unread: 0, items: [] });
    await db.query(`INSERT INTO "Notification" ("id", "userId", "kind", "payload") VALUES (gen_random_uuid(), $1, 'act.new_version', '{}'::jsonb)`, [user.id]);
    const notes = NotificationList.parse(await (await ctx.get("/v1/me/notifications")).json());
    expect(notes.unread).toBe(1);
    expect((await ctx.post("/v1/me/notifications/read", { data: {} })).status()).toBe(400);
    expect((await bare.post("/v1/me/notifications/read", { data: { all: true } })).status()).toBe(403);
    expect((await ctx.post("/v1/me/notifications/read", { data: { ids: [notes.items[0]!.id] } })).status()).toBe(204);
    const read = NotificationList.parse(await (await ctx.get("/v1/me/notifications")).json());
    expect(read.unread).toBe(0);
    expect(read.items[0]!.readAt).not.toBeNull();

    // export
    const exported = await ctx.get("/v1/me/export");
    expect(exported.status()).toBe(200);
    expect(exported.headers()["content-disposition"]).toContain("attachment");
    const data = AccountExport.parse(await exported.json());
    expect(data.user.email).toBe(address);
    expect(data.bookmarks.map((b) => b.id)).toEqual([bookmark.id]);
    expect(data.alerts).toHaveLength(1);
    expect(data.notifications).toHaveLength(1);

    // delete bookmark and alert
    expect((await ctx.delete(`/v1/me/bookmarks/${bookmark.id}`)).status()).toBe(204);
    const gone = await ctx.delete(`/v1/me/bookmarks/${bookmark.id}`);
    expect(gone.status()).toBe(404);
    expect(BookmarkList.parse(await (await ctx.get("/v1/me/bookmarks")).json()).items).toEqual([]);
    expect((await ctx.delete(`/v1/me/alerts/${act.id}`)).status()).toBe(204);
    expect(AlertList.parse(await (await ctx.get("/v1/me/alerts")).json()).items).toEqual([]);

    // account deletion needs the confirmation word
    expect((await ctx.delete("/v1/me", { data: {} })).status()).toBe(400);
    expect((await ctx.delete("/v1/me", { data: { confirm: "sterge" } })).status()).toBe(400);
    expect((await bare.delete("/v1/me", { data: { confirm: "STERGE" } })).status()).toBe(403);
    expect((await ctx.get("/v1/me")).status()).toBe(200);
    expect((await ctx.delete("/v1/me", { data: { confirm: "STERGE" } })).status()).toBe(204);
    expect((await ctx.get("/v1/me")).status()).toBe(401);
    expect((await bare.get("/v1/me")).status()).toBe(401);

    // the same address starts again with a new, empty account
    const fresh = await newCtx(playwright);
    const token = await requestToken(fresh, address);
    const res = await fresh.post("/v1/auth/verify", { data: { token } });
    expect(res.status()).toBe(200);
    const again = UserResponse.parse(await res.json()).user;
    expect(again.email).toBe(address);
    expect(again.id).not.toBe(user.id);
    expect(again.name).toBeNull();
    expect(BookmarkList.parse(await (await fresh.get("/v1/me/bookmarks")).json()).items).toEqual([]);
  });
});

test.describe("notification settings", () => {
  test("email summaries are on by default and can be turned off in the profile", async ({ playwright }) => {
    const { ctx, user } = await signIn(playwright);
    expect(user).toMatchObject({ emailNotifications: true });
    const off = await ctx.patch("/v1/me", { data: { emailNotifications: false } });
    expect(off.status()).toBe(200);
    expect(await off.json()).toMatchObject({ user: { emailNotifications: false, name: null } });
    expect((await ctx.patch("/v1/me", { data: {} })).status()).toBe(400);
    expect((await ctx.patch("/v1/me", { data: { emailNotifications: "no" } })).status()).toBe(400);
  });

  test("the unread count is its own cheap endpoint", async ({ playwright, request }) => {
    const { ctx, user } = await signIn(playwright);
    expect(await (await ctx.get("/v1/me/notifications/unread")).json()).toEqual({ unread: 0 });
    await db.query(`INSERT INTO "Notification" ("id", "userId", "kind", "payload") VALUES (gen_random_uuid(), $1, 'act.new_version', '{}')`, [user.id]);
    expect(await (await ctx.get("/v1/me/notifications/unread")).json()).toEqual({ unread: 1 });
    expect((await request.get("/v1/me/notifications/unread")).status()).toBe(401);
  });

  test("the unsubscribe link works without signing in and does not reveal whether a token exists", async ({ playwright, request }) => {
    const { ctx, user } = await signIn(playwright);
    const { rows } = await db.query<{ unsubscribeToken: string }>('SELECT "unsubscribeToken" FROM "User" WHERE "id" = $1', [user.id]);
    expect((await request.post("/v1/notifications/unsubscribe", { data: { token: rows[0]!.unsubscribeToken } })).status()).toBe(403);
    expect((await request.post("/v1/notifications/unsubscribe", { headers: CSRF, data: { token: "x" } })).status()).toBe(400);
    expect((await request.post("/v1/notifications/unsubscribe", { headers: CSRF, data: { token: randomUUID() } })).status()).toBe(204);
    expect(UserResponse.parse(await (await ctx.get("/v1/me")).json()).user).toMatchObject({ emailNotifications: true });
    expect((await request.post("/v1/notifications/unsubscribe", { headers: CSRF, data: { token: rows[0]!.unsubscribeToken } })).status()).toBe(204);
    expect(UserResponse.parse(await (await ctx.get("/v1/me")).json()).user).toMatchObject({ emailNotifications: false });
  });
});

test.describe("roles", () => {
  test("a USER session is 403 FORBIDDEN on admin routes", async ({ playwright }) => {
    const { ctx } = await signIn(playwright);
    for (const url of ["/v1/admin/overview", `/v1/admin/review-tasks/${randomUUID()}`]) {
      const res = await ctx.get(url);
      expect(res.status()).toBe(403);
      expect(await res.json()).toEqual({ error: "FORBIDDEN" });
    }
  });

  test("an EDITOR reaches review routes but not ADMIN-only routes", async ({ playwright }) => {
    const { ctx, user, email: address } = await signIn(playwright);
    await setRole(user.id, "EDITOR");
    expect(UserResponse.parse(await (await ctx.get("/v1/me")).json()).user.role).toBe("EDITOR");

    const adminOnly = await ctx.get("/v1/admin/overview");
    expect(adminOnly.status()).toBe(403);
    expect(await adminOnly.json()).toEqual({ error: "FORBIDDEN" });
    expect((await ctx.get("/v1/admin/import-jobs")).status()).toBe(403);

    const missing = await ctx.get(`/v1/admin/review-tasks/${randomUUID()}`);
    expect(missing.status()).toBe(404);
    expect(ErrorBody.parse(await missing.json()).error).toBe("REVIEW_TASK_NOT_FOUND");

    // resolving as a session needs no `reviewer` and is audited as the user
    const act = (await db.query<{ id: string }>('SELECT "id" FROM "LegalAct" ORDER BY "slug" LIMIT 1')).rows[0]!;
    const task = (
      await db.query<{ id: string }>(
        `INSERT INTO "ReviewTask" ("id", "kind", "legalActId", "payload", "updatedAt") VALUES (gen_random_uuid(), 'VALIDATION_FAILED', $1, '{}'::jsonb, now()) RETURNING "id"`,
        [act.id],
      )
    ).rows[0]!;
    try {
      const detail = ReviewTaskDetail.parse(await (await ctx.get(`/v1/admin/review-tasks/${task.id}`)).json());
      expect(detail.task.id).toBe(task.id);

      const bare = await playwright.request.newContext({ baseURL, storageState: await ctx.storageState() });
      contexts.push(bare);
      expect((await bare.post(`/v1/admin/review-tasks/${task.id}/resolve`, { data: { note: "Checked against the official text." } })).status()).toBe(403);

      const res = await ctx.post(`/v1/admin/review-tasks/${task.id}/resolve`, { data: { note: "Checked against the official text." } });
      expect(res.status()).toBe(200);
      expect(ClosedReviewTask.parse(await res.json())).toMatchObject({ id: task.id, status: "RESOLVED" });

      const audit = await db.query('SELECT "actorLabel", "actorUserId", "targetId" FROM "AuditLog" WHERE "action" = $1 AND "actorLabel" = $2', ["review_task.resolved", `user:${address}`]);
      expect(audit.rows).toEqual([{ actorLabel: `user:${address}`, actorUserId: user.id, targetId: task.id }]);
      const stored = await db.query('SELECT "resolvedByLabel" FROM "ReviewTask" WHERE "id" = $1', [task.id]);
      expect(stored.rows[0]).toEqual({ resolvedByLabel: `user:${address}` });
    } finally {
      await db.query('DELETE FROM "AuditLog" WHERE "actorLabel" = $1', [`user:${address}`]);
      await db.query('DELETE FROM "ReviewTask" WHERE "id" = $1', [task.id]);
    }
  });

  test("an ADMIN session can use the admin overview", async ({ playwright }) => {
    const { ctx, user } = await signIn(playwright);
    await setRole(user.id, "ADMIN");
    const res = await ctx.get("/v1/admin/overview");
    expect(res.status()).toBe(200);
    expect(AdminOverview.parse(await res.json()).totals.acts).toBeGreaterThanOrEqual(10);
    expect((await ctx.get(`/v1/admin/review-tasks/${randomUUID()}`)).status()).toBe(404);
  });
});

test.describe("plans", () => {
  test("GET /v1/plans is public and lists only the free plan", async ({ request }) => {
    const res = await request.get("/v1/plans");
    expect(res.status()).toBe(200);
    const body = PlansResponse.parse(await res.json());
    expect(body.billingEnabled).toBe(false);
    expect(body.plans.map((p) => p.code)).toEqual(["free"]);
    expect(body.plans[0]!.priceMonthlyRon).toBeNull();
    expect(body.plans[0]!.limits).toEqual({ assistantQuestionsPerDay: 5, bookmarks: 1000, alerts: 200 });
  });

  test("GET /v1/me/plan is 401 when signed out", async ({ request }) => {
    const res = await request.get("/v1/me/plan");
    expect(res.status()).toBe(401);
    expect(await res.json()).toEqual({ error: "NOT_SIGNED_IN" });
  });

  test("a fresh user is on the free plan with zero usage", async ({ playwright }) => {
    const { ctx } = await signIn(playwright);
    const body = MyPlanResponse.parse(await (await ctx.get("/v1/me/plan")).json());
    expect(body).toMatchObject({
      planCode: "free",
      billingEnabled: false,
      limits: { assistantQuestionsPerDay: 5 },
      usage: { assistantQuestionsToday: 0, bookmarks: 0, alerts: 0 },
    });
  });
});

import type { Db, Prisma } from "@lege/db";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import {
  AccountError,
  authenticateSession,
  deleteAccount,
  exportAccount,
  followAct,
  listNotifications,
  LOGIN_LINKS_PER_HOUR,
  LOGIN_TOKEN_TTL_MS,
  markNotificationsRead,
  requestLoginToken,
  revokeSession,
  saveBookmark,
  SESSION_TTL_MS,
  verifyLoginToken,
} from "../../src/accounts/accounts.js";
import { createImportJob, runSearchImport } from "../../src/ingest/import-runner.js";
import { planForUser, usageForUser } from "../../src/plans/plans.js";
import { acceptVersion, createManualCorrection } from "../../src/review/review.js";
import { syntheticAct, syntheticSearchResponse, type SyntheticLegi } from "../helpers.js";
import { resetDb, ScriptedAuthoritativeProvider, testDb } from "./db.js";

const db: Db = testDb();

afterAll(async () => {
  await db.$disconnect();
});

beforeEach(async () => {
  await resetDb(db);
});

async function ingest(records: SyntheticLegi[]) {
  const provider = new ScriptedAuthoritativeProvider(() => syntheticSearchResponse(records));
  const query = { title: "test" };
  const jobId = await createImportJob(db, provider, { kind: "TARGETED", params: { query } as unknown as Prisma.InputJsonValue, triggeredBy: "test" });
  return runSearchImport({ db, provider, importJobId: jobId, query, maxPages: 1 });
}

async function code(p: Promise<unknown>): Promise<string | null> {
  return p.then(
    () => null,
    (e: unknown) => (e instanceof AccountError ? e.code : `unexpected: ${String(e)}`),
  );
}

async function signIn(email = "Ana@Example.ro", now = new Date()) {
  const { token } = await requestLoginToken(db, email, now);
  return verifyLoginToken(db, token, { now, userAgent: "vitest" });
}

describe("sign-in tokens", () => {
  it("normalizes the address and stores only a hash", async () => {
    const r = await requestLoginToken(db, "  Ana@Example.RO ");
    expect(r.email).toBe("ana@example.ro");
    const row = await db.loginToken.findFirstOrThrow();
    expect(row.tokenHash).not.toContain(r.token);
    expect(row.tokenHash).toMatch(/^[0-9a-f]{64}$/);
  });

  it("rejects malformed addresses", async () => {
    expect(await code(requestLoginToken(db, "not-an-email"))).toBe("EMAIL_INVALID");
  });

  it(`allows ${LOGIN_LINKS_PER_HOUR} links per address per hour`, async () => {
    const now = new Date("2026-12-06T10:00:00Z");
    for (let i = 0; i < LOGIN_LINKS_PER_HOUR; i++) await requestLoginToken(db, "a@b.ro", now);
    expect(await code(requestLoginToken(db, "a@b.ro", now))).toBe("RATE_LIMITED");
    expect(await code(requestLoginToken(db, "other@b.ro", now))).toBeNull();
    expect(await code(requestLoginToken(db, "a@b.ro", new Date(now.getTime() + 3600_001)))).toBeNull();
  });

  it("a link creates the user once, is single-use and expires", async () => {
    const now = new Date("2026-12-06T10:00:00Z");
    const first = await signIn("ana@example.ro", now);
    expect(first.user).toMatchObject({ email: "ana@example.ro", role: "USER", name: null });
    const again = await signIn("ana@example.ro", now);
    expect(again.user.id).toBe(first.user.id);
    expect(await db.user.count()).toBe(1);

    const { token } = await requestLoginToken(db, "ana@example.ro", now);
    await verifyLoginToken(db, token, { now });
    expect(await code(verifyLoginToken(db, token, { now }))).toBe("TOKEN_USED");
    expect(await code(verifyLoginToken(db, "x".repeat(43), { now }))).toBe("TOKEN_INVALID");

    const late = await requestLoginToken(db, "late@example.ro", now);
    expect(await code(verifyLoginToken(db, late.token, { now: new Date(now.getTime() + LOGIN_TOKEN_TTL_MS + 1) }))).toBe("TOKEN_EXPIRED");
  });

  it("concurrent redemption of one link yields one session", async () => {
    const { token } = await requestLoginToken(db, "race@example.ro");
    const results = await Promise.allSettled([verifyLoginToken(db, token), verifyLoginToken(db, token), verifyLoginToken(db, token)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await db.userSession.count()).toBe(1);
  });
});

describe("sessions", () => {
  it("authenticates, refreshes lastSeenAt sparingly, expires and revokes", async () => {
    const now = new Date("2026-12-06T10:00:00Z");
    const { sessionToken, user } = await signIn("s@example.ro", now);
    expect(await authenticateSession(db, sessionToken, new Date(now.getTime() + 60_000))).toMatchObject({ id: user.id });
    expect((await db.userSession.findFirstOrThrow()).lastSeenAt.toISOString()).toBe(now.toISOString());
    await authenticateSession(db, sessionToken, new Date(now.getTime() + 11 * 60_000));
    expect((await db.userSession.findFirstOrThrow()).lastSeenAt.getTime()).toBe(now.getTime() + 11 * 60_000);

    expect(await authenticateSession(db, sessionToken, new Date(now.getTime() + SESSION_TTL_MS + 1))).toBeNull();
    expect(await authenticateSession(db, "garbage", now)).toBeNull();
    await revokeSession(db, sessionToken, now);
    expect(await authenticateSession(db, sessionToken, now)).toBeNull();
  });
});

describe("bookmarks, alerts and limits", () => {
  it("upserts bookmarks per act and article, and enforces the plan limit on new ones", async () => {
    await ingest([syntheticAct(2001), syntheticAct(2002)]);
    const [a1, a2] = await db.legalAct.findMany({ orderBy: { createdAt: "asc" } });
    const { user } = await signIn();
    const b = await saveBookmark(db, user.id, { actId: a1!.id, note: "prima" }, { limit: 2 });
    const same = await saveBookmark(db, user.id, { actId: a1!.id, note: "modificată" }, { limit: 2 });
    expect(same.id).toBe(b.id);
    expect(same.note).toBe("modificată");
    await saveBookmark(db, user.id, { actId: a1!.id, articleKey: "2" }, { limit: 2 });
    expect(await code(saveBookmark(db, user.id, { actId: a2!.id }, { limit: 2 }))).toBe("LIMIT_REACHED");
    // Updating an existing bookmark is allowed at the limit.
    expect(await code(saveBookmark(db, user.id, { actId: a1!.id, note: "iar" }, { limit: 2 }))).toBeNull();
    expect(await code(saveBookmark(db, user.id, { actId: crypto.randomUUID() }))).toBe("ACT_NOT_FOUND");
  });

  it("following an act is idempotent and limited", async () => {
    await ingest([syntheticAct(2001), syntheticAct(2002)]);
    const [a1, a2] = await db.legalAct.findMany({ orderBy: { createdAt: "asc" } });
    const { user } = await signIn();
    await followAct(db, user.id, a1!.id, { limit: 1 });
    expect(await code(followAct(db, user.id, a1!.id, { limit: 1 }))).toBeNull();
    expect(await code(followAct(db, user.id, a2!.id, { limit: 1 }))).toBe("LIMIT_REACHED");
  });
});

describe("notifications to followers", () => {
  const ONLY_ARTICLE_1 = " LEGE nr. 1 din 2 martie 2020 privind un act de TEST sintetic \n + \n Articolul 1   Prima prevedere de test. ";

  it("a new source version, an accepted version and a correction each notify followers once", async () => {
    await ingest([syntheticAct(1001)]);
    const a = await db.legalAct.findFirstOrThrow();
    const { user: follower } = await signIn("f@example.ro");
    const { user: other } = await signIn("o@example.ro");
    await followAct(db, follower.id, a.id);
    // A follower who deleted the account gets nothing.
    const { user: gone } = await signIn("gone@example.ro");
    await followAct(db, gone.id, a.id);
    await deleteAccount(db, gone.id);

    // New text from the source that becomes current.
    const changed = syntheticAct(1001, {
      Text: " LEGE nr. 1 din 2 martie 2020 privind un act de TEST sintetic \n + \n Articolul 1   Prima prevedere de test, modificată. \n + \n Articolul 2   (1) Primul alineat de test. (2) Al doilea alineat de test. ",
    });
    await ingest([changed]);
    let n = await listNotifications(db, follower.id);
    expect(n.unread).toBe(1);
    expect(n.items[0]).toMatchObject({ kind: "act.new_version", payload: { actId: a.id, sequence: 2, reason: "source" } });
    expect((await listNotifications(db, other.id)).items).toHaveLength(0);
    expect(await db.notification.count({ where: { userId: gone.id } })).toBe(0);

    // The same text again: no new version, no notification.
    await ingest([changed]);
    expect((await listNotifications(db, follower.id)).items).toHaveLength(1);

    // A held-back version, then accepted by a reviewer.
    await ingest([syntheticAct(1001, { Text: ONLY_ARTICLE_1 })]);
    expect((await listNotifications(db, follower.id)).items).toHaveLength(1);
    await acceptVersion({ db, legalActId: a.id, sequence: 3, note: "Article 2 repealed", actor: { label: "admin-token:t" } });
    n = await listNotifications(db, follower.id);
    expect(n.items[0]).toMatchObject({ payload: { sequence: 3, reason: "accepted" } });

    await createManualCorrection({
      db,
      legalActId: a.id,
      edits: [{ find: "Prima prevedere", replace: "Prima dispoziție" }],
      reason: "Typo confirmed in the official text",
      actor: { label: "admin-token:t" },
    });
    n = await listNotifications(db, follower.id);
    expect(n.items[0]).toMatchObject({ payload: { sequence: 4, versionKind: "MANUAL_CORRECTION", reason: "correction" } });
    expect(n.unread).toBe(3);

    expect(await markNotificationsRead(db, follower.id, { ids: [n.items[0]!.id] })).toBe(1);
    expect((await listNotifications(db, follower.id)).unread).toBe(2);
    expect(await markNotificationsRead(db, other.id, { all: true })).toBe(0);
    expect(await markNotificationsRead(db, follower.id, { all: true })).toBe(2);
  });
});

describe("GDPR", () => {
  it("export holds the user's data; deletion scrubs it and ends sessions", async () => {
    await ingest([syntheticAct(2001)]);
    const a = await db.legalAct.findFirstOrThrow();
    const { user, sessionToken } = await signIn("gdpr@example.ro");
    await saveBookmark(db, user.id, { actId: a.id, note: "notă" });
    await followAct(db, user.id, a.id);
    await db.aIConversation.create({ data: { userId: user.id, title: "q", messages: [] } });

    const exported = await exportAccount(db, user.id);
    expect(exported.user.email).toBe("gdpr@example.ro");
    expect(exported.bookmarks).toHaveLength(1);
    expect(exported.alerts).toHaveLength(1);
    expect(exported.assistantConversations).toHaveLength(1);
    expect(exported.sessions).toHaveLength(1);
    expect(JSON.stringify(exported)).not.toContain("tokenHash");

    await deleteAccount(db, user.id);
    const row = await db.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(row).toMatchObject({ email: `deleted-${user.id}@deleted.invalid`, name: null, emailVerified: null });
    expect(row.deletedAt).not.toBeNull();
    expect(await authenticateSession(db, sessionToken)).toBeNull();
    expect(await db.userBookmark.count()).toBe(0);
    expect(await db.userLegislativeAlert.count()).toBe(0);
    expect(await db.aIConversation.count()).toBe(0);
    expect(await db.loginToken.count({ where: { email: "gdpr@example.ro" } })).toBe(0);

    // The address can sign up again, as a new account.
    const again = await signIn("gdpr@example.ro");
    expect(again.user.id).not.toBe(user.id);
  });
});

describe("plans", () => {
  it("everyone is on the free plan, even with a subscription row; usage counts today's questions", async () => {
    const now = new Date("2026-12-06T10:00:00Z");
    const { user } = await signIn("p@example.ro", now);
    expect((await planForUser(db, user.id, now)).code).toBe("free");

    await db.userSubscription.create({ data: { userId: user.id, planCode: "pro", status: "ACTIVE", currentPeriodEnd: new Date("2027-01-01T00:00:00Z") } });
    expect((await planForUser(db, user.id, now)).code).toBe("free");

    await db.aIConversation.create({ data: { userId: user.id, messages: [], createdAt: new Date("2026-12-05T23:59:59Z") } });
    await db.aIConversation.create({ data: { userId: user.id, messages: [], createdAt: new Date("2026-12-06T00:00:01Z") } });
    expect(await usageForUser(db, user.id, now)).toEqual({ assistantQuestionsToday: 1, bookmarks: 0, alerts: 0 });
  });
});

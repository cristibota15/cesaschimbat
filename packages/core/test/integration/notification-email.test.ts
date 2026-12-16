import type { Db } from "@lege/db";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { countUnreadNotifications, deleteAccount, requestLoginToken, unsubscribeByToken, updateProfile, verifyLoginToken } from "../../src/accounts/accounts.js";
import { deliverNotificationEmails, type OutgoingEmail } from "../../src/accounts/notification-email.js";
import { resetDb, testDb } from "./db.js";

const db: Db = testDb();
const WEB = "https://lege.example";
const now = new Date("2026-12-15T12:00:00Z");

afterAll(async () => {
  await db.$disconnect();
});

beforeEach(async () => {
  await resetDb(db);
});

async function user(email: string) {
  const { token } = await requestLoginToken(db, email, now);
  return (await verifyLoginToken(db, token, { now })).user;
}

async function notify(userId: string, title: string, extra: { createdAt?: Date; readAt?: Date; sentAt?: Date } = {}) {
  return db.notification.create({
    data: { userId, kind: "act.new_version", payload: { slug: title.toLowerCase(), title, reason: "source" }, createdAt: extra.createdAt ?? now, readAt: extra.readAt ?? null, sentAt: extra.sentAt ?? null },
  });
}

function recorder() {
  const sent: OutgoingEmail[] = [];
  return { sent, send: async (e: OutgoingEmail) => void sent.push(e) };
}

describe("deliverNotificationEmails", () => {
  it("one email per user with every pending item; emailed items are not sent again", async () => {
    const ana = await user("ana@example.ro");
    const bob = await user("bob@example.ro");
    await notify(ana.id, "Legea A");
    await notify(ana.id, "Legea B");
    await notify(bob.id, "Legea C");
    const r = recorder();
    const summary = await deliverNotificationEmails(db, r.send, { webUrl: WEB, now });
    expect(summary).toMatchObject({ users: 2, emailed: 2, notifications: 3, failed: 0 });
    const toAna = r.sent.find((e) => e.to === "ana@example.ro")!;
    expect(toAna.subject).toBe("2 noutăți pentru actele favorite");
    expect(toAna.text).toContain("Legea A");
    expect(toAna.text).toContain("Legea B");
    expect(await db.notification.count({ where: { sentAt: null } })).toBe(0);
    // In-app state is untouched: emailing does not mark anything read.
    expect(await countUnreadNotifications(db, ana.id)).toBe(2);

    const again = recorder();
    expect((await deliverNotificationEmails(db, again.send, { webUrl: WEB, now })).emailed).toBe(0);
    expect(again.sent).toHaveLength(0);
  });

  it("skips items read in the app, old items, users who turned emails off and deleted accounts", async () => {
    const ana = await user("ana@example.ro");
    const off = await user("off@example.ro");
    const gone = await user("gone@example.ro");
    await notify(ana.id, "Citit", { readAt: now });
    await notify(ana.id, "Vechi", { createdAt: new Date(now.getTime() - 4 * 24 * 3600_000) });
    await notify(off.id, "Legea D");
    await updateProfile(db, off.id, { emailNotifications: false });
    await notify(gone.id, "Legea E");
    await deleteAccount(db, gone.id, now);
    const r = recorder();
    expect(await deliverNotificationEmails(db, r.send, { webUrl: WEB, now })).toMatchObject({ users: 0, emailed: 0 });
    expect(r.sent).toHaveLength(0);
  });

  it("a failed send releases the items for the next run and stops after maxFailures", async () => {
    const users = [await user("a@example.ro"), await user("b@example.ro"), await user("c@example.ro")];
    for (const u of users) await notify(u.id, `Legea ${u.email}`);
    const failing = async () => {
      throw new Error("SMTP down");
    };
    const summary = await deliverNotificationEmails(db, failing, { webUrl: WEB, now, maxFailures: 2 });
    expect(summary).toMatchObject({ emailed: 0, failed: 2 });
    expect(await db.notification.count({ where: { sentAt: null } })).toBe(3);

    const r = recorder();
    expect((await deliverNotificationEmails(db, r.send, { webUrl: WEB, now })).emailed).toBe(3);
  });

  it("caps the items listed in one email and counts the rest", async () => {
    const ana = await user("ana@example.ro");
    for (let i = 0; i < 4; i++) await notify(ana.id, `Legea ${i}`, { createdAt: new Date(now.getTime() - (10 - i) * 60_000) });
    const r = recorder();
    await deliverNotificationEmails(db, r.send, { webUrl: WEB, now, maxItemsPerEmail: 2 });
    expect(r.sent[0]!.subject).toBe("4 noutăți pentru actele favorite");
    expect(r.sent[0]!.text).toContain("Încă 2 notificări în cont.");
    expect(r.sent[0]!.text).toContain("Legea 3");
    expect(r.sent[0]!.text).not.toContain("Legea 0");
    expect(await db.notification.count({ where: { sentAt: null } })).toBe(0);
  });

  it("dry run previews and changes nothing", async () => {
    const ana = await user("ana@example.ro");
    await notify(ana.id, "Legea A");
    const r = recorder();
    const summary = await deliverNotificationEmails(db, r.send, { webUrl: WEB, now, dryRun: true });
    expect(summary.preview).toHaveLength(1);
    expect(r.sent).toHaveLength(0);
    expect(await db.notification.count({ where: { sentAt: null } })).toBe(1);
  });
});

describe("email settings", () => {
  it("emails are on by default; the profile and the unsubscribe token turn them off", async () => {
    const ana = await user("ana@example.ro");
    expect(ana.emailNotifications).toBe(true);
    expect((await updateProfile(db, ana.id, { emailNotifications: false })).emailNotifications).toBe(false);
    expect((await updateProfile(db, ana.id, { emailNotifications: true })).name).toBeNull();

    const { unsubscribeToken } = await db.user.findUniqueOrThrow({ where: { id: ana.id }, select: { unsubscribeToken: true } });
    await unsubscribeByToken(db, "00000000-0000-4000-8000-000000000000");
    await unsubscribeByToken(db, "not-a-token");
    expect((await db.user.findUniqueOrThrow({ where: { id: ana.id } })).emailNotifications).toBe(true);
    await unsubscribeByToken(db, unsubscribeToken);
    expect((await db.user.findUniqueOrThrow({ where: { id: ana.id } })).emailNotifications).toBe(false);
  });
});

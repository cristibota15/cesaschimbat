import { randomBytes } from "node:crypto";
import type { Db, Prisma, User, VersionKind } from "@lege/db";
import { sha256 } from "../hash.js";

type Tx = Prisma.TransactionClient;

export type AccountErrorCode =
  | "EMAIL_INVALID"
  | "RATE_LIMITED"
  | "TOKEN_INVALID"
  | "TOKEN_EXPIRED"
  | "TOKEN_USED"
  | "ACT_NOT_FOUND"
  | "NOT_FOUND"
  | "LIMIT_REACHED";

export class AccountError extends Error {
  constructor(
    readonly code: AccountErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "AccountError";
  }
}

export const LOGIN_TOKEN_TTL_MS = 30 * 60 * 1000;
export const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;
/** Sign-in links per email address per hour. */
export const LOGIN_LINKS_PER_HOUR = 5;
/** lastSeenAt is refreshed at most this often, to avoid a write per request. */
const SESSION_TOUCH_MS = 10 * 60 * 1000;

const EMAIL = /^[^\s@]{1,64}@[^\s@]{1,253}\.[^\s@]{2,}$/;

export function normalizeEmail(input: string): string {
  const email = input.trim().toLowerCase();
  if (email.length > 254 || !EMAIL.test(email)) throw new AccountError("EMAIL_INVALID", "Invalid email address");
  return email;
}

function newToken(): string {
  return randomBytes(32).toString("base64url");
}

export interface PublicUser {
  id: string;
  email: string;
  name: string | null;
  role: User["role"];
  /** New notifications are also emailed as a summary. */
  emailNotifications: boolean;
}

function publicUser(u: Pick<User, "id" | "email" | "name" | "role" | "emailNotifications">): PublicUser {
  return { id: u.id, email: u.email, name: u.name, role: u.role, emailNotifications: u.emailNotifications };
}

/**
 * Creates a one-time sign-in token for an email address. The raw token is
 * returned for the caller to send; only its hash is stored. The same answer
 * is given whether or not an account exists, so addresses cannot be probed.
 */
export async function requestLoginToken(db: Db, rawEmail: string, now = new Date()): Promise<{ email: string; token: string; expiresAt: Date }> {
  const email = normalizeEmail(rawEmail);
  const recent = await db.loginToken.count({ where: { email, createdAt: { gt: new Date(now.getTime() - 3600_000) } } });
  if (recent >= LOGIN_LINKS_PER_HOUR) throw new AccountError("RATE_LIMITED", "Too many sign-in links requested for this address");
  const token = newToken();
  const expiresAt = new Date(now.getTime() + LOGIN_TOKEN_TTL_MS);
  await db.loginToken.create({ data: { email, tokenHash: sha256(token), expiresAt, createdAt: now } });
  return { email, token, expiresAt };
}

/** Exchanges a sign-in token for a session. Creates the user on first sign-in. */
export async function verifyLoginToken(
  db: Db,
  token: string,
  opts: { userAgent?: string | null; now?: Date } = {},
): Promise<{ user: PublicUser; sessionToken: string; expiresAt: Date }> {
  const now = opts.now ?? new Date();
  return db.$transaction(async (tx) => {
    const row = await tx.loginToken.findUnique({ where: { tokenHash: sha256(token) } });
    if (!row) throw new AccountError("TOKEN_INVALID", "Unknown sign-in link");
    if (row.usedAt) throw new AccountError("TOKEN_USED", "Sign-in link already used");
    if (row.expiresAt <= now) throw new AccountError("TOKEN_EXPIRED", "Sign-in link expired");
    // Conditional update: a link can be redeemed once even under concurrent clicks.
    const { count } = await tx.loginToken.updateMany({ where: { id: row.id, usedAt: null }, data: { usedAt: now } });
    if (count === 0) throw new AccountError("TOKEN_USED", "Sign-in link already used");

    const user = await tx.user.upsert({
      where: { email: row.email },
      create: { email: row.email, emailVerified: now },
      update: { emailVerified: now },
    });
    const sessionToken = newToken();
    const expiresAt = new Date(now.getTime() + SESSION_TTL_MS);
    await tx.userSession.create({
      data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt, createdAt: now, lastSeenAt: now, userAgent: opts.userAgent?.slice(0, 300) ?? null },
    });
    return { user: publicUser(user), sessionToken, expiresAt };
  });
}

/** The signed-in user for a session cookie value, or null. */
export async function authenticateSession(db: Db, sessionToken: string, now = new Date()): Promise<PublicUser | null> {
  if (!sessionToken || sessionToken.length > 200) return null;
  const session = await db.userSession.findUnique({ where: { tokenHash: sha256(sessionToken) }, include: { user: true } });
  if (!session || session.revokedAt || session.expiresAt <= now || session.user.deletedAt) return null;
  if (now.getTime() - session.lastSeenAt.getTime() > SESSION_TOUCH_MS) {
    await db.userSession.update({ where: { id: session.id }, data: { lastSeenAt: now } });
  }
  return publicUser(session.user);
}

export async function revokeSession(db: Db, sessionToken: string, now = new Date()): Promise<void> {
  await db.userSession.updateMany({ where: { tokenHash: sha256(sessionToken), revokedAt: null }, data: { revokedAt: now } });
}

export async function updateProfile(db: Db, userId: string, data: { name?: string | null; emailNotifications?: boolean }): Promise<PublicUser> {
  return publicUser(await db.user.update({ where: { id: userId }, data: { name: data.name, emailNotifications: data.emailNotifications } }));
}

/**
 * Turns notification emails off from the link in an email, without signing
 * in. The same answer for unknown tokens, so tokens cannot be probed.
 */
export async function unsubscribeByToken(db: Db, token: string): Promise<void> {
  if (!/^[0-9a-f-]{36}$/i.test(token)) return;
  await db.user.updateMany({ where: { unsubscribeToken: token, deletedAt: null }, data: { emailNotifications: false } });
}

/** GDPR export: everything stored about the user, as plain data. */
export async function exportAccount(db: Db, userId: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  const [bookmarks, alerts, notifications, conversations, sessions, subscriptions] = [
    await db.userBookmark.findMany({ where: { userId }, include: { legalAct: { select: { slug: true, title: true } } } }),
    await db.userLegislativeAlert.findMany({ where: { userId }, include: { legalAct: { select: { slug: true, title: true } } } }),
    await db.notification.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
    await db.aIConversation.findMany({ where: { userId }, orderBy: { createdAt: "asc" } }),
    await db.userSession.findMany({ where: { userId }, select: { createdAt: true, lastSeenAt: true, expiresAt: true, revokedAt: true, userAgent: true } }),
    await db.userSubscription.findMany({ where: { userId } }),
  ];
  return {
    exportedAt: new Date().toISOString(),
    user: {
      id: user.id,
      email: user.email,
      name: user.name,
      role: user.role,
      emailVerified: user.emailVerified,
      emailNotifications: user.emailNotifications,
      createdAt: user.createdAt,
    },
    bookmarks,
    alerts,
    notifications,
    assistantConversations: conversations,
    sessions,
    subscriptions,
  };
}

/**
 * GDPR deletion: personal data is removed, the user row is kept scrubbed so
 * audit records that reference it stay consistent.
 */
export async function deleteAccount(db: Db, userId: string, now = new Date()): Promise<void> {
  await db.$transaction(async (tx) => {
    await tx.userBookmark.deleteMany({ where: { userId } });
    await tx.userLegislativeAlert.deleteMany({ where: { userId } });
    await tx.notification.deleteMany({ where: { userId } });
    await tx.aIConversation.deleteMany({ where: { userId } });
    await tx.userSession.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: now } });
    const user = await tx.user.findUniqueOrThrow({ where: { id: userId } });
    await tx.loginToken.deleteMany({ where: { email: user.email } });
    await tx.user.update({
      where: { id: userId },
      data: { email: `deleted-${userId}@deleted.invalid`, name: null, emailVerified: null, emailNotifications: false, deletedAt: now },
    });
  });
}

const actBrief = { id: true, slug: true, title: true, actType: true, actNumber: true, actYear: true, validationStatus: true } as const;

export async function listBookmarks(db: Db, userId: string) {
  return db.userBookmark.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: { id: true, articleKey: true, note: true, createdAt: true, legalAct: { select: actBrief } },
  });
}

/** Adds or updates a bookmark on an act or one of its articles. */
export async function saveBookmark(
  db: Db,
  userId: string,
  input: { actId: string; articleKey?: string | null; note?: string | null },
  opts: { limit?: number } = {},
) {
  const act = await db.legalAct.findUnique({ where: { id: input.actId }, select: { id: true } });
  if (!act) throw new AccountError("ACT_NOT_FOUND", "Act not found");
  const articleKey = input.articleKey ?? null;
  // The unique key includes a nullable column, so look up explicitly.
  const existing = await db.userBookmark.findFirst({ where: { userId, legalActId: act.id, articleKey } });
  const select = { id: true, articleKey: true, note: true, createdAt: true, legalAct: { select: actBrief } } as const;
  if (existing) return db.userBookmark.update({ where: { id: existing.id }, data: { note: input.note ?? null }, select });
  if (opts.limit !== undefined && (await db.userBookmark.count({ where: { userId } })) >= opts.limit) {
    throw new AccountError("LIMIT_REACHED", `Bookmark limit of ${opts.limit} reached for this plan`);
  }
  return db.userBookmark.create({ data: { userId, legalActId: act.id, articleKey, note: input.note ?? null }, select });
}

export async function deleteBookmark(db: Db, userId: string, id: string): Promise<void> {
  const { count } = await db.userBookmark.deleteMany({ where: { id, userId } });
  if (!count) throw new AccountError("NOT_FOUND", "Bookmark not found");
}

export async function listAlerts(db: Db, userId: string) {
  return db.userLegislativeAlert.findMany({
    where: { userId },
    orderBy: { createdAt: "desc" },
    select: { id: true, active: true, createdAt: true, legalAct: { select: actBrief } },
  });
}

export async function followAct(db: Db, userId: string, actId: string, opts: { limit?: number } = {}) {
  const act = await db.legalAct.findUnique({ where: { id: actId }, select: { id: true } });
  if (!act) throw new AccountError("ACT_NOT_FOUND", "Act not found");
  if (opts.limit !== undefined) {
    const already = await db.userLegislativeAlert.findUnique({ where: { userId_legalActId: { userId, legalActId: act.id } }, select: { id: true } });
    if (!already && (await db.userLegislativeAlert.count({ where: { userId } })) >= opts.limit) {
      throw new AccountError("LIMIT_REACHED", `Alert limit of ${opts.limit} reached for this plan`);
    }
  }
  return db.userLegislativeAlert.upsert({
    where: { userId_legalActId: { userId, legalActId: act.id } },
    create: { userId, legalActId: act.id },
    update: { active: true },
    select: { id: true, active: true, createdAt: true, legalAct: { select: actBrief } },
  });
}

export async function unfollowAct(db: Db, userId: string, actId: string): Promise<void> {
  const { count } = await db.userLegislativeAlert.deleteMany({ where: { userId, legalActId: actId } });
  if (!count) throw new AccountError("NOT_FOUND", "Not following this act");
}

export async function listNotifications(db: Db, userId: string, limit = 50) {
  const [unread, items] = [
    await db.notification.count({ where: { userId, readAt: null } }),
    await db.notification.findMany({
      where: { userId },
      orderBy: { createdAt: "desc" },
      take: limit,
      select: { id: true, kind: true, payload: true, readAt: true, createdAt: true },
    }),
  ];
  return { unread, items };
}

export async function countUnreadNotifications(db: Db, userId: string): Promise<number> {
  return db.notification.count({ where: { userId, readAt: null } });
}

export async function markNotificationsRead(db: Db, userId: string, input: { ids?: string[]; all?: boolean }, now = new Date()): Promise<number> {
  const where: Prisma.NotificationWhereInput = { userId, readAt: null, ...(input.all ? {} : { id: { in: input.ids ?? [] } }) };
  return (await db.notification.updateMany({ where, data: { readAt: now } })).count;
}

/**
 * Tells everyone following an act that a new text is now shown for it. Runs
 * inside the transaction that made the version current, so a notification
 * exists exactly when the change does.
 */
export async function notifyFollowers(
  tx: Tx,
  args: { legalActId: string; sequence: number; versionKind: VersionKind; reason: "source" | "accepted" | "correction" },
): Promise<number> {
  const act = await tx.legalAct.findUniqueOrThrow({ where: { id: args.legalActId }, select: { slug: true, title: true } });
  const followers = await tx.userLegislativeAlert.findMany({
    where: { legalActId: args.legalActId, active: true, user: { deletedAt: null } },
    select: { userId: true },
  });
  if (!followers.length) return 0;
  await tx.notification.createMany({
    data: followers.map((f) => ({
      userId: f.userId,
      kind: "act.new_version",
      payload: { actId: args.legalActId, slug: act.slug, title: act.title, sequence: args.sequence, versionKind: args.versionKind, reason: args.reason },
    })),
  });
  return followers.length;
}

import type { Db, Prisma } from "@lege/db";
import { silentLogger, type Logger } from "../logger.js";

/**
 * Emails users a summary of their new notifications. Notifications are always
 * stored in the account (in-app); this only sends a copy. One email per user
 * per run, holding every notification that is unread, not yet emailed and
 * recent. A user who has read it in the app is not emailed about it.
 */

export interface OutgoingEmail {
  to: string;
  subject: string;
  text: string;
  headers: Record<string, string>;
}

export type SendEmail = (email: OutgoingEmail) => Promise<void>;

export interface NotificationLike {
  kind: string;
  payload: Prisma.JsonValue;
  createdAt: Date;
}

const WATCH_KIND_TEXT: Record<string, string> = {
  AMENDS: "act de modificare",
  REPEALS: "abrogare",
  IMPLEMENTS: "act de aplicare",
  INTERPRETS: "interpretare (CCR / ÎCCJ)",
  CORRECTS: "rectificare",
  REPUBLISHES: "republicare",
  MENTIONS: "menționare",
};

const VERSION_REASON: Record<string, string> = {
  source: "text nou preluat din sursa oficială",
  accepted: "text nou confirmat de un editor",
  correction: "textul afișat a fost corectat",
};

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

function roDate(iso: string | null): string | null {
  const m = iso?.match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : null;
}

function gazette(p: unknown): string | null {
  if (!p || typeof p !== "object") return null;
  const g = p as Record<string, unknown>;
  const number = g["number"] === undefined || g["number"] === null ? null : String(g["number"]);
  if (!number) return null;
  const part = str(g["part"]);
  const date = roDate(str(g["date"]));
  return `Monitorul Oficial${part ? `, Partea ${part}` : ""}, nr. ${number}${date ? ` din ${date}` : ""}`;
}

function url(webUrl: string, path: string): string {
  return new URL(path, webUrl).toString();
}

/** Lines describing one notification, the first being its heading. */
export function describeNotification(n: NotificationLike, webUrl: string): string[] {
  const p = (n.payload && typeof n.payload === "object" && !Array.isArray(n.payload) ? n.payload : {}) as Record<string, unknown>;
  const title = str(p["title"]);
  const slug = str(p["slug"]);
  const actLink = slug ? url(webUrl, `/acte/${encodeURIComponent(slug)}`) : null;
  const commonName = str(p["commonName"]);
  switch (n.kind) {
    case "watch.update": {
      const kind = WATCH_KIND_TEXT[str(p["kind"]) ?? ""] ?? "act nou";
      const changes = slug && /^(?:AMENDS|REPEALS)$/u.test(str(p["kind"]) ?? "") ? `Versiune veche vs nouă: ${url(webUrl, `/acte/${encodeURIComponent(slug)}/modificari`)}` : null;
      return [`${commonName ?? "Act favorit"}: ${kind}`, title, gazette(p["publication"]), changes ?? actLink].filter((l): l is string => !!l);
    }
    case "watch.mo_notice":
      return [
        `${commonName ?? "Act favorit"}: publicat azi în Monitorul Oficial, textul nu este încă disponibil`,
        title,
        gazette(p["issue"]),
        url(webUrl, "/ultimele-modificari"),
      ].filter((l): l is string => !!l);
    case "act.new_version":
      return [`${title ?? "Act favorit"}: ${VERSION_REASON[str(p["reason"]) ?? ""] ?? "text nou"}`, actLink].filter((l): l is string => !!l);
    default:
      return [title ?? "Notificare nouă", actLink].filter((l): l is string => !!l);
  }
}

export function composeNotificationEmail(
  user: { email: string; unsubscribeToken: string },
  items: NotificationLike[],
  opts: { webUrl: string; more?: number },
): OutgoingEmail {
  const total = items.length + (opts.more ?? 0);
  const unsubscribe = url(opts.webUrl, `/dezabonare?t=${encodeURIComponent(user.unsubscribeToken)}`);
  const lines = ["Bună ziua,", "", "Au apărut noutăți pentru actele pe care le-ați adăugat la favorite:", ""];
  for (const n of items) {
    const [head, ...rest] = describeNotification(n, opts.webUrl);
    lines.push(`* ${head}`, ...rest.map((l) => `  ${l}`), "");
  }
  if (opts.more) lines.push(`Încă ${opts.more} ${opts.more === 1 ? "notificare" : "notificări"} în cont.`, "");
  lines.push(
    `Toate notificările: ${url(opts.webUrl, "/cont/notificari")}`,
    "",
    "Textul autentic al actelor este cel publicat în Monitorul Oficial.",
    "",
    "--",
    "Primiți acest mesaj pentru că ați adăugat acte la favorite.",
    `Nu mai primiți e-mailuri: ${unsubscribe}`,
    `Setări: ${url(opts.webUrl, "/cont#notificari-email")}`,
  );
  return {
    to: user.email,
    subject: total === 1 ? "O noutate pentru actele favorite" : `${total} noutăți pentru actele favorite`,
    text: lines.join("\n"),
    headers: { "List-Unsubscribe": `<${unsubscribe}>` },
  };
}

export interface DeliverSummary {
  users: number;
  emailed: number;
  notifications: number;
  failed: number;
  /** With dryRun: the emails that would be sent. Nothing is claimed or sent. */
  preview?: OutgoingEmail[];
}

/**
 * Sends the pending summaries. Notifications are claimed (sentAt set) before
 * sending and released again if sending fails, so a failure is retried on
 * the next run and a success is never repeated. After `maxFailures` failed
 * sends in one run (the mail server is likely down) the run stops.
 */
export async function deliverNotificationEmails(
  db: Db,
  send: SendEmail,
  opts: { webUrl: string; now?: Date; windowHours?: number; maxUsers?: number; maxItemsPerEmail?: number; maxFailures?: number; logger?: Logger; dryRun?: boolean },
): Promise<DeliverSummary> {
  const now = opts.now ?? new Date();
  const logger = opts.logger ?? silentLogger;
  const since = new Date(now.getTime() - (opts.windowHours ?? 72) * 3600_000);
  const maxItems = opts.maxItemsPerEmail ?? 30;
  const pending: Prisma.NotificationWhereInput = {
    sentAt: null,
    readAt: null,
    createdAt: { gte: since },
    user: { deletedAt: null, emailNotifications: true, emailVerified: { not: null } },
  };
  const users = await db.notification.findMany({ where: pending, distinct: ["userId"], select: { userId: true }, take: opts.maxUsers ?? 500 });
  const summary: DeliverSummary = { users: users.length, emailed: 0, notifications: 0, failed: 0, ...(opts.dryRun ? { preview: [] } : {}) };
  for (const { userId } of users) {
    const user = await db.user.findUniqueOrThrow({ where: { id: userId }, select: { email: true, unsubscribeToken: true } });
    const rows = await db.notification.findMany({
      where: { ...pending, userId },
      orderBy: { createdAt: "asc" },
      select: { id: true, kind: true, payload: true, createdAt: true },
    });
    if (!rows.length) continue;
    const shown = rows.slice(-maxItems);
    const email = composeNotificationEmail(user, shown, { webUrl: opts.webUrl, more: rows.length - shown.length });
    if (summary.preview) {
      summary.preview.push(email);
      continue;
    }
    const ids = rows.map((r) => r.id);
    const claimed = await db.notification.updateMany({ where: { id: { in: ids }, sentAt: null }, data: { sentAt: now } });
    if (claimed.count !== ids.length) {
      // Another run is sending these: leave them to it.
      await db.notification.updateMany({ where: { id: { in: ids }, sentAt: now }, data: { sentAt: null } });
      continue;
    }
    try {
      await send(email);
      summary.emailed++;
      summary.notifications += rows.length;
    } catch (err) {
      await db.notification.updateMany({ where: { id: { in: ids }, sentAt: now }, data: { sentAt: null } });
      summary.failed++;
      logger.warn({ userId, err: err instanceof Error ? err.message : String(err) }, "notify.email_failed");
      if (summary.failed >= (opts.maxFailures ?? 3)) break;
    }
  }
  return summary;
}

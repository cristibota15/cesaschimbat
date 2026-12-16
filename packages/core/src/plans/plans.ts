import type { Db } from "@lege/db";

/**
 * The service is free for everybody (owner's decision, 2026-12-15): there is
 * one plan and nothing is sold. Its limits are fair-use limits that protect
 * the service; the assistant's daily limit exists because each question has a
 * model cost. UserSubscription rows, if any exist, are ignored.
 */
export interface PlanLimits {
  /** Assistant questions per user per UTC day. */
  assistantQuestionsPerDay: number;
  bookmarks: number;
  /** Acts a user can mark as favorite (and be notified about). */
  alerts: number;
}

export interface Plan {
  code: string;
  name: string;
  /** Always null: the service is free. Kept so the API shape does not change. */
  priceMonthlyRon: number | null;
  features: string[];
  limits: PlanLimits;
}

export const DEFAULT_PLAN_CODE = "free";

export const FREE_PLAN: Plan = {
  code: DEFAULT_PLAN_CODE,
  name: "Gratuit",
  priceMonthlyRon: null,
  features: [
    "Căutare în acte și articole",
    "Textul actelor și compararea versiunilor",
    "Acte favorite, cu notificări în cont și pe e-mail",
    "Modificările Codului fiscal, ale normelor și ale Codului de procedură fiscală",
    "Asistent, cu o limită zilnică de întrebări",
  ],
  limits: { assistantQuestionsPerDay: 5, bookmarks: 1_000, alerts: 200 },
};

export const PLANS: readonly Plan[] = [FREE_PLAN];

export async function planForUser(_db: Db, _userId: string, _now = new Date()): Promise<Plan> {
  return FREE_PLAN;
}

export function startOfUtcDay(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

export interface Usage {
  assistantQuestionsToday: number;
  bookmarks: number;
  alerts: number;
}

/** Each assistant question is one AIConversation row (failed calls are removed). */
export async function usageForUser(db: Db, userId: string, now = new Date()): Promise<Usage> {
  return {
    assistantQuestionsToday: await db.aIConversation.count({ where: { userId, createdAt: { gte: startOfUtcDay(now) } } }),
    bookmarks: await db.userBookmark.count({ where: { userId } }),
    alerts: await db.userLegislativeAlert.count({ where: { userId } }),
  };
}

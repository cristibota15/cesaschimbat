/**
 * Product features that are switched off for now (owner's decision,
 * 2026-12-15): the first audience is accountants reading the fiscal codes.
 * Server-side only; client components receive the value from their parent.
 */
const on = (v: string | undefined) => v === "1" || v === "true";

export const FEATURES = {
  /** Accounts, favorites, notifications and the email settings. */
  accounts: on(process.env.FEATURE_ACCOUNTS),
  /** The AI assistant. */
  assistant: on(process.env.FEATURE_ASSISTANT),
} as const;

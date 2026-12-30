// Grouping for /ultimele-modificari: one entry per act, however many codes it touches.
import type { WatchKey, WatchNotice, WatchRelationKind, WatchUpdate } from "./types";

export interface LatestAct {
  act: WatchUpdate["act"];
  relations: Array<{ watchKey: WatchKey; kind: WatchRelationKind }>;
}

/** Acts newest first by publication date; acts without one come last. */
export function groupUpdates(updates: readonly WatchUpdate[]): LatestAct[] {
  const byAct = new Map<string, LatestAct>();
  for (const u of updates) {
    const entry = byAct.get(u.act.id) ?? { act: u.act, relations: [] };
    if (!entry.relations.some((r) => r.watchKey === u.watchKey)) entry.relations.push({ watchKey: u.watchKey, kind: u.kind });
    byAct.set(u.act.id, entry);
  }
  const date = (a: LatestAct) => a.act.publication?.date ?? "";
  return [...byAct.values()].sort((a, b) => date(b).localeCompare(date(a)));
}

export type LatestNotice = WatchNotice;

/** Announced acts of the given kinds whose text has not arrived; once it has, the act itself is listed. */
export function groupNotices(notices: readonly WatchNotice[], kinds: readonly string[]): LatestNotice[] {
  const byId = new Map<string, LatestNotice>();
  for (const n of notices) {
    if (n.act || !kinds.includes(n.kind)) continue;
    const seen = byId.get(n.id);
    byId.set(n.id, seen ? { ...seen, watchKeys: [...new Set([...seen.watchKeys, ...n.watchKeys])] } : n);
  }
  return [...byId.values()].sort((a, b) => (b.issue.date ?? "").localeCompare(a.issue.date ?? ""));
}

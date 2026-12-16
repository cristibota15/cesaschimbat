import type { ActType, Db, Prisma, RelationshipKind } from "@lege/db";

type Tx = Prisma.TransactionClient;

/**
 * Relationship hints read from an act's title, e.g. "LEGE nr. 12/2015 pentru
 * modificarea și completarea Legii nr. 53/2003". These are hints (confidence
 * below 1, detectedBy TEXT_PARSER): they are shown as such and never change
 * any stored text (ROADMAP Phase 2, item 6).
 */

export interface ActReference {
  /** As written, e.g. "Legii nr. 53/2003". */
  text: string;
  actType: ActType;
  number: string;
  year: number;
  /** Offset in the searched text. */
  index: number;
}

export interface TitleHint {
  kind: RelationshipKind;
  referenceText: string;
  target: { actType: ActType; number: string; year: number };
  confidence: number;
}

const MONTHS = "ianuarie|februarie|martie|aprilie|mai|iunie|iulie|august|septembrie|octombrie|noiembrie|decembrie";

// Longest names first so "Ordonanței de urgență a Guvernului" is not read as "Ordonanței".
const TYPE_NAMES: Array<[RegExp, ActType]> = [
  [/^ordonan[țţt](?:a|ei) de urgen[țţt][aăe] a guvernului(?: rom[âa]niei)?$/i, "ORDONANTA_URGENTA"],
  [/^ordonan[țţt](?:a|ei) guvernului(?: rom[âa]niei)?$/i, "ORDONANTA"],
  [/^hot[ăa]r[âîa]r(?:ea|ii) guvernului(?: rom[âa]niei)?$/i, "HOTARARE_GUVERN"],
  [/^legi[il]?$|^legea$/i, "LEGE"],
  [/^decret(?:ul|ului)?(?:-lege)?$/i, "DECRET"],
];

const NAME =
  "(Ordonan[țţt](?:a|ei) de urgen[țţt][aăe] a Guvernului(?: Rom[âa]niei)?|Ordonan[țţt](?:a|ei) Guvernului(?: Rom[âa]niei)?|Hot[ăa]r[âîa]r(?:ea|ii) Guvernului(?: Rom[âa]niei)?|Legii|Legea|Decretului|Decretul)";
// "nr. 53/2003", "nr. 1.072/2009" or "nr. 382 din 31 mai 1991".
const NUMBER = `nr\\.\\s*(\\d{1,3}(?:\\.\\d{3})*|\\d+)\\s*(?:\\/\\s*(\\d{4})|din\\s+\\d{1,2}\\s+(?:${MONTHS})\\s+(\\d{4}))`;
const REFERENCE = new RegExp(`${NAME}\\s+${NUMBER}`, "giu");

function typeFor(name: string): ActType | null {
  const n = name.replace(/\s+/g, " ").trim();
  for (const [re, t] of TYPE_NAMES) if (re.test(n)) return t;
  return null;
}

/** Numbered references to laws, ordinances, government decisions and decrees. */
export function parseActReferences(text: string): ActReference[] {
  const out: ActReference[] = [];
  for (const m of text.matchAll(REFERENCE)) {
    const actType = typeFor(m[1] ?? "");
    const year = Number(m[3] ?? m[4]);
    if (!actType || !m[2] || !Number.isInteger(year) || year < 1800 || year > 2100) continue;
    out.push({ text: m[0].replace(/\s+/g, " "), actType, number: m[2].replace(/\./g, ""), year, index: m.index ?? 0 });
  }
  return out;
}

/**
 * What the act does to the act named right after a verb phrase. Only the
 * first reference after the phrase is taken: "modificarea Legii nr. X privind
 * ... Legea nr. Y" amends X, not Y.
 */
const VERBS: Array<[RegExp, RelationshipKind, number]> = [
  [/\b(?:pentru|privind)\s+(?:modificarea|completarea|modificarea\s+și\s+completarea|modificarea\s+si\s+completarea|completarea\s+și\s+modificarea)\b/giu, "AMENDS", 0.9],
  [/\b(?:pentru|privind)\s+abrogarea\b/giu, "REPEALS", 0.9],
  [/\b(?:pentru|privind)\s+aprobarea\b/giu, "APPROVES", 0.9],
  [/\b(?:pentru\s+punerea\s+în\s+aplicare|de\s+aplicare|pentru\s+aplicarea|privind\s+aplicarea)\b/giu, "IMPLEMENTS", 0.8],
];

/** Hints from a title. Every numbered reference not claimed by a verb is a plain REFERENCES hint. */
export function titleRelationshipHints(title: string, self?: { actType: ActType; actNumber: string | null; actYear: number | null }): TitleHint[] {
  const text = title.replace(/\s+/g, " ");
  const refs = parseActReferences(text);
  const claimed = new Map<number, TitleHint>();

  // A decision "referitoare la ... Legea nr. 71/2011 pentru punerea în aplicare a ..." or a decree
  // "pentru promulgarea Legii privind aprobarea ..." quotes another act's title: its verbs are not this act's.
  const quotesOthers = self?.actType === "DECIZIE" || self?.actType === "DECIZIE_CCR";
  for (const [verb, kind, confidence] of quotesOthers ? [] : VERBS) {
    for (const v of text.matchAll(verb)) {
      const at = v.index ?? 0;
      // Only the act's own subject: the phrase must come before any other act is named.
      if (refs.some((r) => r.index < at) || /promulg/i.test(text.slice(0, at))) continue;
      const after = at + v[0].length;
      const next = refs.find((r) => r.index >= after);
      // The reference must follow the phrase closely ("modificarea alin. 3 al art. 4 din Ordonanța ..." is still fine).
      if (!next || next.index - after > 80 || claimed.has(next.index)) continue;
      claimed.set(next.index, { kind, referenceText: next.text, target: { actType: next.actType, number: next.number, year: next.year }, confidence });
    }
  }

  // A correction notice names the act it corrects.
  if (self?.actType === "RECTIFICARE" && refs[0] && !claimed.has(refs[0].index)) {
    const r = refs[0];
    claimed.set(r.index, { kind: "CORRECTS", referenceText: r.text, target: { actType: r.actType, number: r.number, year: r.year }, confidence: 0.9 });
  }

  const hints: TitleHint[] = [];
  const seen = new Set<string>();
  for (const r of refs) {
    const isSelf = self && self.actType === r.actType && self.actNumber === r.number && self.actYear === r.year;
    if (isSelf) continue;
    const h = claimed.get(r.index) ?? { kind: "REFERENCES" as const, referenceText: r.text, target: { actType: r.actType, number: r.number, year: r.year }, confidence: 0.6 };
    const key = `${h.kind}|${h.referenceText}`;
    if (seen.has(key)) continue;
    seen.add(key);
    hints.push(h);
  }
  return hints;
}

/** Acts that a reference can mean. More than one is possible (republications, code records). */
export async function actsForReference(db: Db | Tx, target: { actType: ActType; number: string; year: number }): Promise<string[]> {
  const rows = await db.legalAct.findMany({
    where: { actType: target.actType, actNumber: target.number, actYear: target.year },
    select: { id: true },
    orderBy: { createdAt: "asc" },
  });
  return rows.map((r) => r.id);
}

/**
 * Replaces an act's TEXT_PARSER relationships with the hints from its current
 * title. A target is linked only when exactly one act matches; otherwise the
 * reference text is kept for read-time resolution.
 */
export async function syncTitleRelationships(tx: Tx, legalActId: string): Promise<number> {
  const act = await tx.legalAct.findUniqueOrThrow({ where: { id: legalActId }, select: { title: true, actType: true, actNumber: true, actYear: true } });
  const hints = titleRelationshipHints(act.title, act);
  await tx.legislativeRelationship.deleteMany({ where: { fromActId: legalActId, detectedBy: "TEXT_PARSER" } });
  for (const h of hints) {
    const candidates = (await actsForReference(tx, h.target)).filter((id) => id !== legalActId);
    await tx.legislativeRelationship.upsert({
      where: { fromActId_kind_referenceText: { fromActId: legalActId, kind: h.kind, referenceText: h.referenceText } },
      // A relationship entered by hand or from source metadata wins over a parsed hint.
      update: {},
      create: {
        fromActId: legalActId,
        toActId: candidates.length === 1 ? candidates[0]! : null,
        referenceText: h.referenceText,
        kind: h.kind,
        detectedBy: "TEXT_PARSER",
        confidence: h.confidence,
      },
    });
  }
  return hints.length;
}

/** Links unresolved hints whose target now exists exactly once (run after imports). */
export async function resolvePendingRelationships(db: Db): Promise<number> {
  const pending = await db.legislativeRelationship.findMany({ where: { toActId: null, detectedBy: "TEXT_PARSER" }, select: { id: true, fromActId: true, referenceText: true } });
  let linked = 0;
  for (const p of pending) {
    const [ref] = parseActReferences(p.referenceText);
    if (!ref) continue;
    const candidates = (await actsForReference(db, ref)).filter((id) => id !== p.fromActId);
    if (candidates.length !== 1) continue;
    await db.legislativeRelationship.update({ where: { id: p.id }, data: { toActId: candidates[0]! } });
    linked++;
  }
  return linked;
}

/** Recomputes hints for every act (after a parser change). */
export async function rebuildTitleRelationships(db: Db): Promise<{ acts: number; hints: number; linked: number }> {
  const acts = await db.legalAct.findMany({ select: { id: true }, orderBy: { createdAt: "asc" } });
  let hints = 0;
  for (const a of acts) hints += await db.$transaction((tx) => syncTitleRelationships(tx, a.id));
  return { acts: acts.length, hints, linked: await resolvePendingRelationships(db) };
}

/** When an act arrives, links pending hints that name it (and only it). */
export async function linkIncomingHints(tx: Tx, legalActId: string): Promise<number> {
  const act = await tx.legalAct.findUniqueOrThrow({ where: { id: legalActId }, select: { actType: true, actNumber: true, actYear: true } });
  if (!act.actNumber || !act.actYear) return 0;
  const n = act.actNumber;
  const dotted = n.length > 3 ? n.replace(/\B(?=(\d{3})+(?!\d))/g, ".") : n;
  const pending = await tx.legislativeRelationship.findMany({
    where: { toActId: null, detectedBy: "TEXT_PARSER", OR: [{ referenceText: { contains: `nr. ${n}` } }, { referenceText: { contains: `nr. ${dotted}` } }] },
    select: { id: true, fromActId: true, referenceText: true },
  });
  let linked = 0;
  for (const p of pending) {
    const [ref] = parseActReferences(p.referenceText);
    if (!ref || ref.actType !== act.actType || ref.number !== n || ref.year !== act.actYear) continue;
    const candidates = (await actsForReference(tx, ref)).filter((id) => id !== p.fromActId);
    if (candidates.length !== 1) continue;
    await tx.legislativeRelationship.update({ where: { id: p.id }, data: { toActId: candidates[0]! } });
    linked++;
  }
  return linked;
}

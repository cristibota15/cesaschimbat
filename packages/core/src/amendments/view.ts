import type { Db } from "@lege/db";
import { findMentions } from "../watch/classify.js";
import { WATCHED_ACTS, type WatchedActSpec } from "../watch/scope.js";
import { resolveWatchedRecords } from "../watch/watch-store.js";
import { containsProvision, extractProvision, findAmendmentSections, provisionLabel, type AmendmentInstruction, type InstructionOp } from "./instructions.js";

/**
 * "Old version vs new version" for an amending act: for each watched act it
 * changes, every instruction with the new text and, where it can be found,
 * the text it replaces. Read from stored texts only; nothing is written.
 *
 * Where the old text comes from, in order:
 * 1. the latest earlier amending act in the database that wrote this
 *    provision (or the paragraph or article containing it);
 * 2. otherwise the watched act's original text as stored (2015).
 * Amendments that are not in the database are not reflected, so the old text
 * can be older than the one in force just before the change. The result says
 * which source was used; the page must say so too.
 */

export interface ActBrief {
  id: string;
  slug: string;
  title: string;
  sourceUrl: string | null;
  validationStatus: string;
  publication: { number: string; date: string; part: string | null } | null;
}

export interface ChangeView {
  point: string | null;
  op: InstructionOp;
  label: string;
  instruction: string;
  newText: string | null;
  oldText: string | null;
  /** The act the old text was read from. */
  oldFrom: { kind: "original" | "amendment"; act: ActBrief } | null;
  /** Why there is no old text, or what to keep in mind about it. */
  oldNote: string | null;
}

export interface TargetView {
  watchKey: string;
  commonName: string;
  citation: string;
  /** The stored text of the amended act (the code or norms record). */
  textRecord: ActBrief | null;
  heading: string;
  header: string;
  changes: ChangeView[];
}

export interface AmendmentView {
  act: ActBrief;
  targets: TargetView[];
}

const briefSelect = {
  id: true,
  slug: true,
  title: true,
  sourceUrl: true,
  validationStatus: true,
  publication: { select: { number: true, part: true, publicationDate: true } },
} as const;

type BriefRow = {
  id: string;
  slug: string;
  title: string;
  sourceUrl: string | null;
  validationStatus: string;
  publication: { number: string; part: string | null; publicationDate: Date } | null;
};

function brief(a: BriefRow): ActBrief {
  return {
    id: a.id,
    slug: a.slug,
    title: a.title,
    sourceUrl: a.sourceUrl,
    validationStatus: a.validationStatus,
    publication: a.publication ? { number: a.publication.number, date: a.publication.publicationDate.toISOString().slice(0, 10), part: a.publication.part } : null,
  };
}

function isTargetOf(spec: WatchedActSpec) {
  // The first act named in a section's opening sentence is the one it amends.
  return (header: string) => findMentions(header)[0]?.spec.key === spec.key;
}

/** Article-based acts: provisions are found by article. The norms are numbered by points within titles, which instructions do not name. */
const isArticleBased = (spec: WatchedActSpec) => spec.records.some((r) => r.actType === "COD");

async function currentText(db: Db, legalActId: string): Promise<string | null> {
  const act = await db.legalAct.findUnique({ where: { id: legalActId }, select: { currentVersion: { select: { normalizedContent: true } } } });
  return act?.currentVersion?.normalizedContent ?? null;
}

async function articleText(db: Db, legalActId: string, articleKey: string): Promise<string | null> {
  const act = await db.legalAct.findUnique({ where: { id: legalActId }, select: { currentVersion: { select: { currentDerivationId: true } } } });
  const derivationId = act?.currentVersion?.currentDerivationId;
  if (!derivationId) return null;
  const row = await db.articleVersion.findFirst({ where: { derivationId, article: { legalActId, articleKey } }, select: { content: true } });
  return row?.content ?? null;
}

interface Earlier {
  act: ActBrief;
  instruction: AmendmentInstruction;
}

/** Earlier amending acts of `spec` in the database, oldest first, with their instructions. */
async function history(db: Db, spec: WatchedActSpec, before: Date, exceptId: string): Promise<Earlier[]> {
  const matches = await db.watchMatch.findMany({
    where: { watchKey: spec.key, kind: { in: ["AMENDS", "REPEALS"] }, legalActId: { not: exceptId }, legalAct: { publication: { publicationDate: { lt: before } } } },
    select: { legalAct: { select: briefSelect } },
  });
  const acts = matches.map((m) => m.legalAct).sort((a, b) => a.publication!.publicationDate.getTime() - b.publication!.publicationDate.getTime());
  const out: Earlier[] = [];
  for (const a of acts) {
    const text = await currentText(db, a.id);
    if (!text) continue;
    for (const s of findAmendmentSections(text, isTargetOf(spec))) for (const instruction of s.instructions) out.push({ act: brief(a), instruction });
  }
  return out;
}

async function oldTextFor(
  db: Db,
  instruction: AmendmentInstruction,
  earlier: Earlier[],
  textRecord: BriefRow | null,
): Promise<Pick<ChangeView, "oldText" | "oldFrom" | "oldNote">> {
  if (instruction.op === "INSERT") return { oldText: null, oldFrom: null, oldNote: "Prevedere nouă: textul anterior nu o conținea." };
  if (!instruction.target.article) return { oldText: null, oldFrom: null, oldNote: "Instrucțiunea nu numește articolul; textul anterior nu a fost căutat." };
  for (let i = earlier.length - 1; i >= 0; i--) {
    const e = earlier[i]!;
    if (!containsProvision(e.instruction.target, instruction.target)) continue;
    if (e.instruction.op === "REPEAL") return { oldText: null, oldFrom: { kind: "amendment", act: e.act }, oldNote: "Prevederea fusese abrogată de acest act." };
    const text = e.instruction.newText ? extractProvision(e.instruction.newText, instruction.target, e.instruction.target) : null;
    if (text) return { oldText: text, oldFrom: { kind: "amendment", act: e.act }, oldNote: null };
    // The provision was rewritten later than the original: the original would be the wrong "old" text.
    return { oldText: null, oldFrom: { kind: "amendment", act: e.act }, oldNote: "Prevederea a fost rescrisă de acest act, dar textul ei nu a putut fi separat automat." };
  }
  if (!textRecord) return { oldText: null, oldFrom: null, oldNote: "Textul actului modificat nu este în baza de date." };
  const article = await articleText(db, textRecord.id, instruction.target.article);
  const text = article ? extractProvision(article, instruction.target) : null;
  if (!text) return { oldText: null, oldFrom: { kind: "original", act: brief(textRecord) }, oldNote: "Prevederea nu a fost găsită în textul original stocat." };
  return {
    oldText: text,
    oldFrom: { kind: "original", act: brief(textRecord) },
    oldNote: "Din textul original. Dacă prevederea a fost modificată între timp de acte care nu sunt în baza de date, textul în vigoare înainte de această modificare poate fi diferit.",
  };
}

export async function amendmentView(db: Db, actId: string): Promise<AmendmentView | null> {
  const act = await db.legalAct.findUnique({ where: { id: actId }, select: { ...briefSelect, currentVersion: { select: { normalizedContent: true } } } });
  if (!act) return null;
  const text = act.currentVersion?.normalizedContent ?? "";
  const targets: TargetView[] = [];
  for (const spec of WATCHED_ACTS) {
    const sections = findAmendmentSections(text, isTargetOf(spec));
    if (!sections.length) continue;
    const records = await resolveWatchedRecords(db, spec);
    const record = records.find((r) => r.actType === "COD" || r.actType === "NORMA") ?? records[0] ?? null;
    const textRecord = record ? await db.legalAct.findUnique({ where: { id: record.id }, select: briefSelect }) : null;
    const articleBased = isArticleBased(spec);
    const earlier = articleBased && act.publication ? await history(db, spec, act.publication.publicationDate, act.id) : [];
    for (const section of sections) {
      const changes: ChangeView[] = [];
      for (const instruction of section.instructions) {
        const old = articleBased
          ? await oldTextFor(db, instruction, earlier, textRecord)
          : { oldText: null, oldFrom: null, oldNote: "Normele sunt numerotate pe puncte în cadrul fiecărui titlu; textul anterior nu este căutat automat." };
        changes.push({ point: instruction.point, op: instruction.op, label: provisionLabel(instruction.target), instruction: instruction.instruction, newText: instruction.newText, ...old });
      }
      targets.push({
        watchKey: spec.key,
        commonName: spec.commonName,
        citation: spec.citation,
        textRecord: textRecord ? brief(textRecord) : null,
        heading: section.heading,
        header: section.header,
        changes,
      });
    }
  }
  return { act: brief(act), targets };
}

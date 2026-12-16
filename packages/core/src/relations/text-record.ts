import type { Db, ValidationStatus } from "@lege/db";
import { parseIsoDate, toUtcDate } from "../text/romanian-dates.js";
import { codeNameMatches, parseTextReference, type TextReference } from "../text/text-reference.js";

export interface TextRecord {
  /** The pointer as written in the source, e.g. "ORDIN nr. 772 din 7 iulie 2026". */
  reference: string;
  /** The record carrying the text, when it is in the database. */
  act: { slug: string; title: string; validationStatus: ValidationStatus; sourceUrl: string } | null;
}

const STATUS_RANK: Record<ValidationStatus, number> = {
  VERIFIED: 0,
  PENDING: 1,
  POTENTIALLY_OUTDATED: 2,
  REQUIRES_REVIEW: 3,
  CONFLICTING_SOURCES: 4,
  FAILED_VALIDATION: 5,
};

/**
 * For a header-only record that points elsewhere (a joint order published
 * under another ministry's number, a law approving a code), the record that
 * holds the text. Null when the act's text is its own.
 */
export async function findTextRecord(db: Db, legalActId: string): Promise<TextRecord | null> {
  const act = await db.legalAct.findUnique({
    where: { id: legalActId },
    select: {
      id: true,
      actType: true,
      actNumber: true,
      actDate: true,
      publicationDate: true,
      currentVersion: { select: { normalizedContent: true } },
    },
  });
  const content = act?.currentVersion?.normalizedContent;
  if (!act || !content || content.length >= 2000) return null;
  const reference = parseTextReference(content, {
    actType: act.actType,
    actNumber: act.actNumber,
    actDate: parseIsoDate(act.actDate?.toISOString().slice(0, 10)),
  });
  if (!reference) return null;
  return { reference: reference.heading, act: await candidate(db, act.id, reference, act.publicationDate) };
}

async function candidate(db: Db, selfId: string, ref: TextReference, publicationDate: Date | null) {
  if (!ref.date) return null;
  const rows = await db.legalAct.findMany({
    where: {
      id: { not: selfId },
      actDate: toUtcDate(ref.date),
      ...(ref.kind === "act" ? { actType: ref.actType, actNumber: ref.number } : { actType: "COD" }),
    },
    select: { slug: true, title: true, rawActType: true, validationStatus: true, sourceUrl: true, publicationDate: true },
  });
  const matching = ref.kind === "code" ? rows.filter((r) => codeNameMatches(r.rawActType, ref.words)) : rows;
  // Same Monitorul Oficial issue first (a joint order), then the best-checked text.
  const samePublication = (r: (typeof rows)[number]) =>
    publicationDate && r.publicationDate?.getTime() === publicationDate.getTime() ? 0 : 1;
  matching.sort(
    (a, b) => samePublication(a) - samePublication(b) || STATUS_RANK[a.validationStatus] - STATUS_RANK[b.validationStatus],
  );
  const best = matching[0];
  return best ? { slug: best.slug, title: best.title, validationStatus: best.validationStatus, sourceUrl: best.sourceUrl } : null;
}

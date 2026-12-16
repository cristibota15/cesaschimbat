import type { ActType } from "@lege/db";
import { mapActType } from "./act-type.js";
import { foldForMatching } from "./normalize.js";
import { compareDates, isValidCalendarDate, parseRomanianDate, type CalendarDate } from "./romanian-dates.js";
import { normalizeActNumber } from "./title.js";

/**
 * Some records on legislatie.just.ro hold only a header and point to another
 * record that carries the text. The pointer is the last line, right after the
 * Monitorul Oficial reference:
 *
 *   joint orders: "... MINISTERUL FINANȚELOR Nr. 966 din 30 iulie 2026 ...
 *                  Publicat în MONITORUL OFICIAL nr. 680 din 17 august 2026
 *                  ORDIN nr. 772 din 7 iulie 2026"
 *   codes:        "LEGE nr. 227 ... Publicat în MONITORUL OFICIAL nr. 688 din
 *                  10 septembrie 2015 COD FISCAL 08/09/2015"
 *                 "... Republicat în MONITORUL OFICIAL nr. 345 din 18 mai 2011 CODUL MUNCII"
 */
export type TextReference =
  | { kind: "act"; heading: string; actType: ActType; number: string; date: CalendarDate }
  | { kind: "code"; heading: string; words: string[]; date: CalendarDate | null };

export interface ReferringAct {
  actType: ActType;
  actNumber: string | null;
  actDate: CalendarDate | null;
}

const PUBLISHED_IN =
  /(?:Re)?publicat[ăa]?\s+[îi]n\s+(?:Monitorul|Buletinul)\s+Oficial(?:\s+al\s+Rom[âa]niei)?(?:\s*,?\s*(?:Partea\s+)?[IVX]+\b)?\s*,?\s+nr\.\s*[\d.]+(?:\s*bis)?\s+din\s+\d{1,2}\s+\p{L}+\s+\d{4}/giu;
const ACT_POINTER =
  /^(ORDIN(?:UL)?|HOT[ĂA]R[ÂA]RE(?:A)?(?:\s+DE\s+GUVERN)?|LEGE(?:A)?|ORDONAN[ȚŢT][ĂA]\s+DE\s+URGEN[ȚŢT][ĂA]|ORDONAN[ȚŢT][ĂA]|DECRET(?:UL)?|DECIZIE|NORME|REGULAMENT)\s+nr\.\s*([\d.]+)\s+din\s+(\d{1,2})\s+(\p{L}+)\s+(\d{4})$/iu;
const CODE_POINTER = /^COD(?:UL)?((?:\s+[\p{L}]+)*)(?:\s*\(R\))?(?:\s+(\d{2})\/(\d{2})\/(\d{4}))?$/u;
/** A pointer is one short heading line; anything longer is real text. */
const MAX_POINTER_LENGTH = 120;
/** Abbreviations the portal uses in code headings. */
const CODE_ABBREVIATIONS: Record<string, string> = { pr: "procedura" };

/** The record this header-only text points to, or null if it does not end with a pointer. */
export function parseTextReference(normalizedContent: string, self: ReferringAct): TextReference | null {
  let end = -1;
  for (const m of normalizedContent.matchAll(PUBLISHED_IN)) end = m.index + m[0].length;
  if (end < 0) return null;
  const tail = normalizedContent.slice(end).replace(/\s+/g, " ").trim();
  if (!tail || tail.length > MAX_POINTER_LENGTH) return null;

  const act = ACT_POINTER.exec(tail);
  if (act) {
    const date = parseRomanianDate(act[3]!, act[4]!, act[5]!);
    if (!date) return null;
    const actType = mapActType(act[1]!.toUpperCase());
    const number = normalizeActNumber(act[2]!);
    const isSelf =
      actType === self.actType && number === self.actNumber && self.actDate !== null && compareDates(date, self.actDate) === 0;
    return isSelf ? null : { kind: "act", heading: tail, actType, number, date };
  }

  const code = CODE_POINTER.exec(tail);
  if (code && self.actType !== "COD") {
    const words = foldForMatching(code[1] ?? "")
      .split(/\s+/)
      .filter(Boolean)
      .map((w) => CODE_ABBREVIATIONS[w] ?? w);
    let date: CalendarDate | null = self.actDate;
    if (code[2]) {
      const d = { year: Number(code[4]), month: Number(code[3]), day: Number(code[2]) };
      date = isValidCalendarDate(d) ? d : self.actDate;
    }
    return { kind: "code", heading: tail, words, date };
  }
  return null;
}

/** True when a code's name ("CODUL DE PROCEDURĂ FISCALĂ") has every word of the pointer ("PR FISCALA"). */
export function codeNameMatches(name: string, words: readonly string[]): boolean {
  const nameWords = foldForMatching(name).split(/[^a-z0-9]+/).filter(Boolean);
  return words.every((w) => nameWords.some((n) => n.startsWith(w)));
}

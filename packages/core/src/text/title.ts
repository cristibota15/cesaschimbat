import { normalizeInline } from "./normalize.js";
import { parseRomanianDate, type CalendarDate } from "./romanian-dates.js";

/**
 * The portal's Titlu field packs three things into one string:
 *   "<HEADING> EMITENT <authority> PUBLICAT ÎN <publication reference>"
 * e.g. "DECRET nr. 190 din 1 februarie 2018 pentru numirea unui procuror
 *       EMITENT Preşedintele României PUBLICAT ÎN Monitorul Oficial nr. 104 din 02 februarie 2018"
 */
export interface ParsedTitle {
  /** Heading only: "DECRET nr. 190 din 1 februarie 2018 pentru numirea unui procuror". */
  title: string;
  /** Leading type phrase as written in the heading, e.g. "DECRET", "ORDONANȚĂ DE URGENȚĂ". */
  headingType: string | null;
  /** Act number without thousands separators ("1.288" -> "1288"). */
  number: string | null;
  actDate: CalendarDate | null;
  issuingAuthority: string | null;
  publication: ParsedPublication | null;
  /** Title carries the "(*republicat*)" / "(*republicată*)" marker. */
  republished: boolean;
  /** Title says the text includes later amendments ("cu modificări până în ..."). */
  consolidated: boolean;
  /** Number of the law that enacted a code, from "(LEGE nr. 53 din ...)". */
  enactingLawNumber: string | null;
}

export interface ParsedPublication {
  name: string;
  part: string | null;
  number: string;
  date: CalendarDate;
}

const DATE_RE = String.raw`(\d{1,2})\s+(\p{L}+)\s+(\d{4})`;
// The type phrase may not contain digits or parentheses: "CODUL MUNCII din 2003 (LEGE nr. 53 ...)"
// must not be read as type "CODUL MUNCII din 2003 (LEGE" with number 53.
const HEADING_RE = new RegExp(String.raw`^([^()\d]+?)\s+nr\.\s*([\d.]+(?:\s*\^\s*\d+)?)\s+din\s+${DATE_RE}`, "u");
const HEADING_NO_NUMBER_RE = new RegExp(String.raw`^([^()\d]+?)\s+din\s+${DATE_RE}`, "u");
const REPUBLISHED_RE = /\(\s*\*?\s*republicat[ăa]?\s*\*?\s*\)/iu;
// "Monitorul Oficial nr. 104 din ...", "MONITORUL OFICIAL I nr. 345 din ...",
// "Monitorul Oficial al României, Partea I, nr. 345 din ...", "BULETINUL OFICIAL NR. 140 din ..."
const PUBLICATION_RE = new RegExp(
  String.raw`(Monitorul Oficial|Buletinul Oficial)(?:\s+al\s+Rom[âa]niei)?(?:\s*,?\s*(?:Partea\s+)?([IVX]+)\b)?\s*,?\s+nr\.\s*([\d.]+(?:\s*bis)?)\s+din\s+${DATE_RE}`,
  "iu",
);
// Codes name their enacting law in parentheses: "CODUL MUNCII din 2003 (LEGE nr. 53 din 24 ianuarie 2003)".
const ENACTING_LAW_RE = new RegExp(String.raw`\(\s*(?:LEGE|Legea)\s+nr\.\s*([\d.]+)\s+din\s+${DATE_RE}\s*\)`, "u");
// Unofficial consolidated forms: "... cu modificări până în august 2001".
const CONSOLIDATED_RE = /\bcu modific[ăa]ri(?:le)?\s+p[âa]n[ăa]\s+(?:[îi]n|la)\b/iu;

export function normalizeActNumber(raw: string): string {
  return raw.replace(/\./g, "").replace(/\s+/g, "");
}

export function parsePublicationReference(text: string): ParsedPublication | null {
  const m = PUBLICATION_RE.exec(text);
  if (!m) return null;
  const date = parseRomanianDate(m[4]!, m[5]!, m[6]!);
  if (!date) return null;
  return {
    name: /^buletinul/i.test(m[1]!) ? "Buletinul Oficial" : "Monitorul Oficial",
    part: m[2] ? m[2].toUpperCase() : null,
    number: normalizeActNumber(m[3]!).replace(/bis$/i, " bis"),
    date,
  };
}

export function parseTitle(rawTitle: string): ParsedTitle {
  const flat = normalizeInline(rawTitle);
  const emitentIdx = flat.search(/\bEMITENT\b/);
  const publicatIdx = flat.search(/\bPUBLICAT[AĂ]?\s+[IÎ]N\b/i);

  const headingEnd = [emitentIdx, publicatIdx].filter((i) => i >= 0).sort((a, b) => a - b)[0] ?? flat.length;
  const title = flat.slice(0, headingEnd).trim();

  let issuingAuthority: string | null = null;
  if (emitentIdx >= 0) {
    const end = publicatIdx > emitentIdx ? publicatIdx : flat.length;
    issuingAuthority = flat.slice(emitentIdx + "EMITENT".length, end).replace(/^\s*:\s*/, "").trim() || null;
  }

  const publication = publicatIdx >= 0 ? parsePublicationReference(flat.slice(publicatIdx)) : null;

  let headingType: string | null = null;
  let number: string | null = null;
  let actDate: CalendarDate | null = null;
  const h = HEADING_RE.exec(title);
  if (h) {
    headingType = h[1]!.trim();
    number = normalizeActNumber(h[2]!);
    actDate = parseRomanianDate(h[3]!, h[4]!, h[5]!);
  } else {
    const h2 = HEADING_NO_NUMBER_RE.exec(title);
    if (h2) {
      headingType = h2[1]!.trim();
      actDate = parseRomanianDate(h2[2]!, h2[3]!, h2[4]!);
    }
  }

  let enactingLawNumber: string | null = null;
  if (!actDate) {
    const e = ENACTING_LAW_RE.exec(title);
    if (e) {
      enactingLawNumber = normalizeActNumber(e[1]!);
      actDate = parseRomanianDate(e[2]!, e[3]!, e[4]!);
    }
  }

  return {
    title,
    headingType,
    number,
    actDate,
    issuingAuthority,
    publication,
    republished: REPUBLISHED_RE.test(title),
    consolidated: CONSOLIDATED_RE.test(title),
    enactingLawNumber,
  };
}

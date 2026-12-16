import type { ActType, Severity, ValidationStatus } from "@lege/db";
import type { NormalizedAct } from "../normalize/record.js";
import { ARTICLE_BEARING_TYPES, mapActType } from "../text/act-type.js";
import { foldForMatching, hasEncodingLoss } from "../text/normalize.js";
import { compareDates, formatIso, type CalendarDate } from "../text/romanian-dates.js";
import { parseTextReference } from "../text/text-reference.js";

/**
 * Validation rules for a single normalized act. Rules never modify data;
 * they report issues. Codes are stable and stored in ValidationError.ruleCode.
 * DATA_INTEGRITY.md lists every rule and its effect on status.
 */

export interface ValidationIssue {
  ruleCode: string;
  severity: Severity;
  message: string;
  details?: Record<string, unknown>;
  /** When true the act cannot be VERIFIED until a human resolves the issue. */
  requiresReview: boolean;
}

export interface ValidationContext {
  now: Date;
}

const MIN_YEAR = 1800;

/** Types that normally have no number of their own. */
const UNNUMBERED_TYPES = new Set<ActType>(["CONSTITUTIE", "COD", "COMUNICAT"]);

/** Types whose text, when article-less and short, is likely a header-only stub. */
const STUB_CHECK_TYPES = new Set<ActType>([
  "CONSTITUTIE",
  "COD",
  "LEGE",
  "LEGE_CONSTITUTIONALA",
  "ORDONANTA_URGENTA",
  "ORDONANTA",
  "HOTARARE_GUVERN",
  "HOTARARE",
  "DECRET_LEGE",
  "ORDIN",
]);

function issue(
  ruleCode: string,
  severity: Severity,
  message: string,
  requiresReview: boolean,
  details?: Record<string, unknown>,
): ValidationIssue {
  return details ? { ruleCode, severity, message, requiresReview, details } : { ruleCode, severity, message, requiresReview };
}

function plausibleDate(d: CalendarDate, now: Date, futureYears: number): boolean {
  return d.year >= MIN_YEAR && d.year <= now.getUTCFullYear() + futureYears;
}

export function validateAct(act: NormalizedAct, ctx: ValidationContext): ValidationIssue[] {
  const out: ValidationIssue[] = [];

  // --- Required metadata ---------------------------------------------------
  if (!act.title.trim()) out.push(issue("META_TITLE_MISSING", "ERROR", "Title is empty", true));
  if (!act.rawActType.trim()) out.push(issue("META_TYPE_MISSING", "ERROR", "Act type is empty", true));
  if (!act.actNumber && !UNNUMBERED_TYPES.has(act.actType)) {
    out.push(issue("META_NUMBER_MISSING", "WARNING", "Act number not found in Numar field or title", false));
  }
  if (!act.actDate) {
    out.push(issue("META_ACT_DATE_UNPARSED", "WARNING", "Adoption date could not be parsed from the title", true));
  }
  if (!act.publication) {
    // Unofficial consolidated forms are not themselves published in the Monitorul Oficial.
    const expected = act.versionKind === "CONSOLIDATED";
    out.push(
      issue(
        "META_PUBLICATION_UNPARSED",
        expected ? "INFO" : "WARNING",
        expected ? "Consolidated form: no publication reference of its own" : "Official publication reference not found in title",
        !expected,
      ),
    );
  }
  if (!act.issuingAuthority) {
    out.push(issue("META_AUTHORITY_MISSING", "WARNING", "Issuing authority is missing", false));
  }

  // --- Source discrepancies --------------------------------------------------
  if (act.titleNumber && act.actNumber && act.titleNumber !== act.actNumber) {
    out.push(
      issue("SOURCE_NUMBER_MISMATCH", "ERROR", "Numar field differs from the number in the title", true, {
        field: act.actNumber,
        title: act.titleNumber,
      }),
    );
  }
  if (act.headingType) {
    const fromHeading = mapActType(act.headingType, act.issuingAuthority);
    if (fromHeading !== "OTHER" && fromHeading !== act.actType) {
      out.push(
        issue("SOURCE_TYPE_MISMATCH", "WARNING", "TipAct differs from the type in the title heading", true, {
          tipAct: act.rawActType,
          heading: act.headingType,
        }),
      );
    }
  }
  if (act.rawIssuingAuthority && hasEncodingLoss(act.rawIssuingAuthority)) {
    const repaired = act.issuingAuthorityOrigin === "field-repaired-from-title";
    out.push(
      issue(
        "SOURCE_ENCODING_LOSS",
        repaired ? "INFO" : "WARNING",
        repaired
          ? "Emitent field had lost diacritics; restored from the title's EMITENT section"
          : "Emitent field has lost diacritics and could not be restored",
        !repaired,
        { raw: act.rawIssuingAuthority, used: act.issuingAuthority },
      ),
    );
  }
  if (hasEncodingLoss(act.title)) {
    out.push(issue("SOURCE_ENCODING_LOSS_TITLE", "WARNING", "Title appears to contain lost diacritics", true));
  }
  if (act.rawPublicationName && act.publication && foldForMatching(act.rawPublicationName) !== foldForMatching(act.publication.name)) {
    out.push(
      issue("SOURCE_PUBLICATION_MISMATCH", "WARNING", "Publicatie field differs from the title's publication", true, {
        field: act.rawPublicationName,
        title: act.publication.name,
      }),
    );
  }

  // --- Dates -----------------------------------------------------------------
  if (act.rawEffectiveDate && !act.effectiveDate) {
    out.push(
      issue("DATE_EFFECTIVE_UNPARSED", "WARNING", "DataVigoare is not an ISO date", true, { raw: act.rawEffectiveDate }),
    );
  }
  for (const [name, d, futureYears] of [
    ["actDate", act.actDate, 0],
    ["publicationDate", act.publication?.date ?? null, 0],
    ["effectiveDate", act.effectiveDate, 5],
  ] as const) {
    if (d && !plausibleDate(d, ctx.now, futureYears)) {
      out.push(issue("DATE_IMPLAUSIBLE", "ERROR", `${name} ${formatIso(d)} is outside the plausible range`, true));
    }
  }
  if (act.actDate && act.publication && compareDates(act.publication.date, act.actDate) < 0) {
    out.push(
      issue("DATE_PUBLISHED_BEFORE_ADOPTED", "ERROR", "Publication date is earlier than the adoption date", true, {
        actDate: formatIso(act.actDate),
        publicationDate: formatIso(act.publication.date),
      }),
    );
  }
  if (act.effectiveDate && act.publication && compareDates(act.effectiveDate, act.publication.date) < 0) {
    // Possible (retroactive provisions are rare but exist), so a warning, not an error.
    out.push(
      issue("DATE_EFFECTIVE_BEFORE_PUBLISHED", "WARNING", "DataVigoare is earlier than the publication date", true, {
        effectiveDate: formatIso(act.effectiveDate),
        publicationDate: formatIso(act.publication.date),
      }),
    );
  }

  // --- Completeness and structure -------------------------------------------
  if (!act.normalizedContent.trim()) {
    out.push(issue("CONTENT_EMPTY", "ERROR", "The act text is empty", true));
  } else if (act.structure.articles.length === 0 && STUB_CHECK_TYPES.has(act.actType)) {
    const reference =
      act.normalizedContent.length < 2000
        ? parseTextReference(act.normalizedContent, { actType: act.actType, actNumber: act.actNumber, actDate: act.actDate })
        : null;
    if (reference) {
      // The source itself says where the text is: joint orders carry it once,
      // under one ministry's number; laws approving a code point to the code.
      out.push(
        issue("CONTENT_IN_OTHER_RECORD", "INFO", `The text is published under ${reference.heading}`, false, {
          reference: reference.heading,
        }),
      );
    } else if (act.normalizedContent.length < 2000) {
      // Seen in practice: LEGE nr. 53/2003 is a header-only record; the code's
      // text is a separate document typed "CODUL MUNCII".
      out.push(
        issue("CONTENT_STUB", "WARNING", "Only a header and no articles: the text may be published as a separate document", true, {
          length: act.normalizedContent.length,
        }),
      );
    } else {
      out.push(issue("STRUCTURE_NO_ARTICLES", "WARNING", "Text without any recognised article heading", true));
    }
  }

  // Court decisions, communiqués and annexes are not article-structured; any
  // "Art." headings in them are quotations, so numbering rules do not apply.
  if (!ARTICLE_BEARING_TYPES.has(act.actType)) {
    return out;
  }

  // Article headings that ended up outside articles suggest the segmentation
  // lost track of the document. Headings inside annexes are expected: the
  // parser leaves an annex only when the act's own numbering continues, so
  // what stays there is the annex's own text (a protocol, a regulation).
  const strayHeadings = act.structure.blocks.filter(
    (b) => b.kind !== "article" && b.kind !== "annex" && /^(?:Articolul|ARTICOLUL|Art\.)\s+\d/u.test(b.text),
  ).length;
  if (strayHeadings > 0) {
    const share = strayHeadings / (strayHeadings + act.structure.articles.length);
    out.push(
      issue(
        "STRUCTURE_UNATTRIBUTED_ARTICLES",
        share > 0.2 ? "WARNING" : "INFO",
        `${strayHeadings} article heading(s) are outside the main article sequence (unparsed blocks)`,
        share > 0.2,
        { strayHeadings, articles: act.structure.articles.length },
      ),
    );
  }

  for (const a of act.structure.articles) {
    if (a.occurrence > 1) {
      out.push(
        issue("STRUCTURE_DUPLICATE_ARTICLE", "ERROR", `Article ${a.baseKey} appears more than once (stored as ${a.key})`, true, {
          position: a.position,
        }),
      );
    }
  }

  const numbered = act.structure.articles.filter((a) => a.number !== null && a.index === null && a.occurrence === 1);
  for (let i = 1; i < numbered.length; i++) {
    const prev = numbered[i - 1]!.number!;
    const cur = numbered[i]!.number!;
    if (cur <= prev) {
      out.push(
        issue("STRUCTURE_ARTICLE_ORDER", "ERROR", `Article ${cur} follows article ${prev}`, true, { prev, cur }),
      );
    } else if (cur !== prev + 1) {
      // Gaps are normal in consolidated texts (repealed articles) but worth a look.
      out.push(issue("STRUCTURE_ARTICLE_GAP", "INFO", `Articles ${prev + 1}..${cur - 1} are missing`, false, { prev, cur }));
    }
  }
  if (numbered.length > 0 && numbered[0]!.number !== 1) {
    out.push(issue("STRUCTURE_FIRST_ARTICLE", "WARNING", `First article is ${numbered[0]!.number}, not 1`, true));
  }
  if (act.structure.articles.some((a) => a.baseKey === "UNIC") && act.structure.articles.length > 1) {
    out.push(issue("STRUCTURE_UNIC_WITH_OTHERS", "ERROR", "'Articol unic' together with other articles", true));
  }
  for (const a of act.structure.articles) {
    // Roman and single articles of amending acts quote paragraphs such as
    // "(1^1)" of other acts, so their markers are never sequential.
    if (a.paragraphNumberingIrregular && a.number !== null) {
      out.push(
        issue("STRUCTURE_PARAGRAPH_NUMBERING", "INFO", `Article ${a.key}: paragraph markers are not sequential`, false),
      );
    }
    if (!a.content.trim()) {
      out.push(issue("STRUCTURE_EMPTY_ARTICLE", "WARNING", `Article ${a.key} has no text`, true));
    }
  }

  return out;
}

/**
 * Status for a version from its issues. VERIFIED additionally requires an
 * authoritative source; data from fixtures or third parties stays PENDING.
 */
export function deriveValidationStatus(issues: ValidationIssue[], authoritative: boolean): ValidationStatus {
  if (issues.some((i) => i.severity === "ERROR")) return "FAILED_VALIDATION";
  if (issues.some((i) => i.requiresReview)) return "REQUIRES_REVIEW";
  return authoritative ? "VERIFIED" : "PENDING";
}

export interface ChangeAssessment {
  suspicious: boolean;
  reasons: string[];
  lengthRatio: number;
  articlesBefore: number;
  articlesAfter: number;
  removedArticles: string[];
  addedArticles: string[];
  changedArticles: string[];
}

/**
 * Compares two versions of the same act. A change from the source is normal
 * (amendments are consolidated); this flags changes that look like a broken
 * or partial response rather than a legal amendment.
 */
export function assessChange(
  before: { normalizedContent: string; articles: Array<{ key: string; contentHash: string }> },
  after: { normalizedContent: string; articles: Array<{ key: string; contentHash: string }> },
): ChangeAssessment {
  const lengthRatio = before.normalizedContent.length === 0 ? 1 : after.normalizedContent.length / before.normalizedContent.length;
  const beforeMap = new Map(before.articles.map((a) => [a.key, a.contentHash]));
  const afterMap = new Map(after.articles.map((a) => [a.key, a.contentHash]));
  const removedArticles = [...beforeMap.keys()].filter((k) => !afterMap.has(k));
  const addedArticles = [...afterMap.keys()].filter((k) => !beforeMap.has(k));
  const changedArticles = [...afterMap.entries()]
    .filter(([k, h]) => beforeMap.has(k) && beforeMap.get(k) !== h)
    .map(([k]) => k);

  const reasons: string[] = [];
  if (lengthRatio < 0.7) reasons.push(`text shrank to ${(lengthRatio * 100).toFixed(0)}% of the previous version`);
  if (before.articles.length > 0 && after.articles.length === 0) reasons.push("all articles disappeared");
  // Repealed articles normally stay in consolidated texts as "abrogat", so
  // disappearing article headings are unusual.
  if (removedArticles.length > 0) reasons.push(`${removedArticles.length} article(s) no longer present`);

  return {
    suspicious: reasons.length > 0,
    reasons,
    lengthRatio,
    articlesBefore: before.articles.length,
    articlesAfter: after.articles.length,
    removedArticles,
    addedArticles,
    changedArticles,
  };
}

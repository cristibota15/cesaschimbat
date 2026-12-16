import type { ActType, VersionKind } from "@lege/db";
import { sha256 } from "../hash.js";
import type { SourceActRecord } from "../providers/types.js";
import { ARTICLE_BEARING_TYPES, mapActType } from "../text/act-type.js";
import { hasEncodingLoss, normalizeDocumentText, normalizeInline, repairFromIntact } from "../text/normalize.js";
import { parseIsoDate, type CalendarDate } from "../text/romanian-dates.js";
import { parseStructure, type DocumentStructure } from "../text/structure.js";
import { normalizeActNumber, parseTitle, type ParsedPublication } from "../text/title.js";

export interface NormalizedAct {
  sourceIdentifier: string;
  sourceUrl: string;
  rawActType: string;
  actType: ActType;
  /** From the Numar field; falls back to the number in the title. */
  actNumber: string | null;
  /** Number found in the title heading, kept separately for cross-checking. */
  titleNumber: string | null;
  actYear: number | null;
  actDate: CalendarDate | null;
  title: string;
  headingType: string | null;
  issuingAuthority: string | null;
  /** How issuingAuthority was obtained. */
  issuingAuthorityOrigin: "field" | "field-repaired-from-title" | "title" | "none";
  rawIssuingAuthority: string | null;
  publication: ParsedPublication | null;
  rawPublicationName: string | null;
  rawEffectiveDate: string | null;
  effectiveDate: CalendarDate | null;
  originalContent: string;
  originalContentHash: string;
  normalizedContent: string;
  contentHash: string;
  structure: DocumentStructure;
  /**
   * legislatie.just.ro returns texts as published in Monitorul Oficial (original
   * or republication). A few old records are unofficial consolidated forms and
   * say so in their title ("cu modificări până în ...").
   */
  versionKind: VersionKind;
}

export function normalizeRecord(record: SourceActRecord): NormalizedAct {
  const parsedTitle = parseTitle(record.rawTitle);
  const fieldAuthority = record.rawIssuingAuthority ? normalizeInline(record.rawIssuingAuthority) : null;

  let issuingAuthority: string | null = fieldAuthority;
  let issuingAuthorityOrigin: NormalizedAct["issuingAuthorityOrigin"] = fieldAuthority ? "field" : "none";
  if (fieldAuthority && hasEncodingLoss(fieldAuthority) && parsedTitle.issuingAuthority) {
    const repaired = repairFromIntact(fieldAuthority, parsedTitle.issuingAuthority);
    if (repaired) {
      issuingAuthority = repaired;
      issuingAuthorityOrigin = "field-repaired-from-title";
    }
  } else if (!fieldAuthority && parsedTitle.issuingAuthority) {
    issuingAuthority = parsedTitle.issuingAuthority;
    issuingAuthorityOrigin = "title";
  }

  // The source uses Numar "0" for documents without a number (codes, communiqués).
  const fieldNumberRaw = record.rawNumber ? normalizeActNumber(record.rawNumber) : null;
  const fieldNumber = fieldNumberRaw && /^0+$/.test(fieldNumberRaw) ? null : fieldNumberRaw;
  const normalizedContent = normalizeDocumentText(record.rawText);
  const actType = mapActType(record.rawActType, issuingAuthority);

  return {
    sourceIdentifier: record.sourceIdentifier,
    sourceUrl: record.sourceUrl,
    rawActType: normalizeInline(record.rawActType),
    actType,
    actNumber: fieldNumber ?? parsedTitle.number,
    titleNumber: parsedTitle.number,
    actYear: parsedTitle.actDate?.year ?? null,
    actDate: parsedTitle.actDate,
    title: parsedTitle.title,
    headingType: parsedTitle.headingType,
    issuingAuthority,
    issuingAuthorityOrigin,
    rawIssuingAuthority: record.rawIssuingAuthority,
    publication: parsedTitle.publication,
    rawPublicationName: record.rawPublicationName,
    rawEffectiveDate: record.rawEffectiveDate,
    effectiveDate: parseIsoDate(record.rawEffectiveDate),
    originalContent: record.rawText,
    originalContentHash: sha256(record.rawText),
    normalizedContent,
    contentHash: sha256(normalizedContent),
    structure: parseStructure(record.rawText, { extractArticles: ARTICLE_BEARING_TYPES.has(actType) }),
    versionKind: parsedTitle.consolidated ? "CONSOLIDATED" : parsedTitle.republished ? "REPUBLICATION" : "ORIGINAL",
  };
}

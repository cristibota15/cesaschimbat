import type { ActType, ValidationStatus, VersionKind } from "@lege/db";
import { sha256, stableStringify } from "../hash.js";
import { normalizeRecord, type NormalizedAct } from "../normalize/record.js";
import type { SourceActRecord } from "../providers/types.js";
import { formatIso } from "../text/romanian-dates.js";
import { baseActSlug, slugify } from "../text/slug.js";
import { deriveValidationStatus, validateAct, type ValidationIssue } from "../validation/rules.js";

/**
 * Version of everything that turns a stored source record into derived data:
 * title/metadata parsing, article segmentation, paragraphs and validation rules.
 *
 * Bump it whenever that output can change for an existing record. The golden
 * test (test/unit/derivation-golden.test.ts) fails if the output for the real
 * captured records changes while this number stays the same.
 *
 * 1: data stored before derivations were tracked (Phase 1).
 * 2: Phase 1 parser, first tracked version.
 * 3: arabic "Articolul N" quoted inside roman or single articles of amending acts stays in that article.
 * 4: header-only records that name the record holding their text (joint orders, laws approving a code) are not stubs.
 * 5: an annex that numbers its own articles (a protocol) keeps those past the act's last article.
 * 6: article headings inside annexes no longer count as unattributed.
 */
export const DERIVATION_VERSION = 6;

/** What a derivation asserts about an act, in a stable, hashable form. */
export interface DerivedActMetadata {
  actType: ActType;
  rawActType: string;
  actNumber: string | null;
  actYear: number | null;
  /** ISO date. */
  actDate: string | null;
  title: string;
  issuingAuthority: string | null;
  publication: { name: string; part: string | null; number: string; date: string } | null;
  entryIntoForceDate: string | null;
  entryIntoForceDateSource: string | null;
}

export interface DerivedArticle {
  key: string;
  heading: string;
  contentHash: string;
  position: number;
}

export interface DerivedOutput {
  act: DerivedActMetadata;
  version: { kind: VersionKind; validFrom: string | null };
  articles: DerivedArticle[];
  issues: Array<Pick<ValidationIssue, "ruleCode" | "severity" | "message" | "details">>;
  status: ValidationStatus;
}

export interface Derived {
  normalized: NormalizedAct;
  issues: ValidationIssue[];
  status: ValidationStatus;
  output: DerivedOutput;
  /** SHA-256 over `output` plus the full paragraph data of every article. */
  outputHash: string;
}

export interface DeriveContext {
  authoritative: boolean;
  now: Date;
  /** Version kind when it is not read from the title (MANUAL_CORRECTION). */
  kind?: VersionKind;
}

/** Pure: source record in, everything we store about it out. No I/O. */
export function deriveRecord(record: SourceActRecord, ctx: DeriveContext): Derived {
  const normalized = normalizeRecord(record);
  const issues = validateAct(normalized, { now: ctx.now });
  const status = deriveValidationStatus(issues, ctx.authoritative);
  const output: DerivedOutput = {
    act: derivedActMetadata(normalized),
    version: {
      kind: ctx.kind ?? normalized.versionKind,
      validFrom: normalized.effectiveDate ? formatIso(normalized.effectiveDate) : null,
    },
    articles: normalized.structure.articles.map((a) => ({
      key: a.key,
      heading: a.heading,
      contentHash: a.contentHash,
      position: a.position,
    })),
    issues: issues.map((i) => ({
      ruleCode: i.ruleCode,
      severity: i.severity,
      message: i.message,
      ...(i.details ? { details: i.details } : {}),
    })),
    status,
  };
  const paragraphs = normalized.structure.articles.map((a) => a.paragraphs);
  const outputHash = sha256(stableStringify({ output, paragraphs }));
  return { normalized, issues, status, output, outputHash };
}

export function derivedActMetadata(n: NormalizedAct): DerivedActMetadata {
  // DataVigoare is the date the returned text form applies from. Only for an
  // original publication is that the act's entry into force; for a
  // republication it is the republication date (e.g. Codul muncii: 2011-05-18,
  // while the code entered into force on 2003-03-01).
  const isOriginal = n.versionKind === "ORIGINAL";
  return {
    actType: n.actType,
    rawActType: n.rawActType,
    actNumber: n.actNumber,
    actYear: n.actYear,
    actDate: n.actDate ? formatIso(n.actDate) : null,
    title: n.title,
    issuingAuthority: n.issuingAuthority,
    publication: n.publication
      ? { name: n.publication.name, part: n.publication.part, number: n.publication.number, date: formatIso(n.publication.date) }
      : null,
    entryIntoForceDate: n.effectiveDate && isOriginal ? formatIso(n.effectiveDate) : null,
    entryIntoForceDateSource: n.effectiveDate && isOriginal ? "source:DataVigoare" : null,
  };
}

export interface DerivationChanges {
  addedArticles: string[];
  removedArticles: string[];
  changedArticles: string[];
  statusBefore: ValidationStatus | null;
  statusAfter: ValidationStatus;
  /** Act metadata fields whose derived value differs: field → [before, after]. */
  metadata: Record<string, [unknown, unknown]>;
  validFrom: [string | null, string | null] | null;
  issuesAdded: string[];
  issuesRemoved: string[];
}

/** Compares a stored derivation (possibly partial, for legacy rows) with a new one. */
export function diffDerivations(
  before: {
    articles: Array<{ key: string; contentHash: string; heading: string; position: number }>;
    status: ValidationStatus | null;
    act: Partial<Record<keyof DerivedActMetadata, unknown>> | null;
    validFrom: string | null;
    issueCodes: string[];
  },
  after: DerivedOutput,
): DerivationChanges {
  const beforeMap = new Map(before.articles.map((a) => [a.key, a]));
  const afterMap = new Map(after.articles.map((a) => [a.key, a]));
  const metadata: Record<string, [unknown, unknown]> = {};
  if (before.act) {
    for (const [field, value] of Object.entries(after.act)) {
      const old = before.act[field as keyof DerivedActMetadata];
      if (old !== undefined && stableStringify(old) !== stableStringify(value)) metadata[field] = [old, value];
    }
  }
  const countCodes = (codes: string[]) => codes.reduce((m, c) => m.set(c, (m.get(c) ?? 0) + 1), new Map<string, number>());
  const beforeCodes = countCodes(before.issueCodes);
  const afterCodes = countCodes(after.issues.map((i) => i.ruleCode));
  const surplus = (a: Map<string, number>, b: Map<string, number>) =>
    [...a.entries()].flatMap(([c, n]) => Array<string>(Math.max(0, n - (b.get(c) ?? 0))).fill(c));
  return {
    addedArticles: [...afterMap.keys()].filter((k) => !beforeMap.has(k)),
    removedArticles: [...beforeMap.keys()].filter((k) => !afterMap.has(k)),
    changedArticles: [...afterMap.entries()]
      .filter(([k, a]) => {
        const b = beforeMap.get(k);
        return b !== undefined && (b.contentHash !== a.contentHash || b.heading !== a.heading || b.position !== a.position);
      })
      .map(([k]) => k),
    statusBefore: before.status,
    statusAfter: after.status,
    metadata,
    validFrom: before.validFrom !== after.version.validFrom ? [before.validFrom, after.version.validFrom] : null,
    issuesAdded: surplus(afterCodes, beforeCodes),
    issuesRemoved: surplus(beforeCodes, afterCodes),
  };
}

export function isEmptyChange(c: DerivationChanges): boolean {
  return (
    !c.addedArticles.length &&
    !c.removedArticles.length &&
    !c.changedArticles.length &&
    c.statusBefore === c.statusAfter &&
    !Object.keys(c.metadata).length &&
    !c.validFrom &&
    !c.issuesAdded.length &&
    !c.issuesRemoved.length
  );
}

/**
 * Slug the act would get from this derivation, before collision handling
 * (a taken slug gets "-<sourceIdentifier>" appended).
 */
export function baseSlugFor(n: Pick<NormalizedAct, "actType" | "actNumber" | "actYear" | "rawActType">): string {
  // Codes have no number; their name ("Codul muncii") identifies them.
  // TipAct carries the code's name ("CODUL MUNCII").
  return n.actType === "COD" && !n.actNumber
    ? [slugify(n.rawActType, 6), n.actYear].filter(Boolean).join("-")
    : baseActSlug({ actType: n.actType, actNumber: n.actNumber, actYear: n.actYear });
}

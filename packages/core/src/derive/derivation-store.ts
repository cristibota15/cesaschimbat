import type { Prisma } from "@lege/db";
import { DERIVATION_VERSION, type DerivationChanges, type Derived, type DerivedActMetadata } from "./derive.js";

type Tx = Prisma.TransactionClient;

export interface WriteDerivationArgs {
  legalActId: string;
  versionId: string;
  rawSourceDocumentId: string | null;
  derived: Derived;
  origin: "ingest" | "reprocess" | "correction";
  importJobId: string | null;
  changes: DerivationChanges | null;
  now: Date;
}

/**
 * Stores a derivation with its articles and issues and makes it the version's
 * current one. The previous derivation is kept, marked superseded, and its
 * open issues are resolved (they described the old parser's reading).
 * Call inside a transaction holding the act's lock.
 */
export async function writeDerivation(tx: Tx, args: WriteDerivationArgs): Promise<{ id: string }> {
  const { derived, legalActId, versionId } = args;
  const derivation = await tx.derivation.create({
    data: {
      legalActVersionId: versionId,
      parserVersion: DERIVATION_VERSION,
      checkedParserVersion: DERIVATION_VERSION,
      outputHash: derived.outputHash,
      origin: args.origin,
      importJobId: args.importJobId,
      ...(args.changes ? { changes: args.changes as unknown as Prisma.InputJsonValue } : {}),
    },
  });

  const articles = derived.normalized.structure.articles;
  if (articles.length) {
    await tx.article.createMany({
      data: articles.map((a) => ({ legalActId, articleKey: a.key, ordinal: a.position })),
      skipDuplicates: true,
    });
    const rows = await tx.article.findMany({
      where: { legalActId, articleKey: { in: articles.map((a) => a.key) } },
      select: { id: true, articleKey: true, ordinal: true },
    });
    const byKey = new Map(rows.map((r) => [r.articleKey, r]));
    // Article.ordinal follows the most recent derivation that contains the article.
    for (const a of articles) {
      const row = byKey.get(a.key)!;
      if (row.ordinal !== a.position) {
        await tx.article.update({ where: { id: row.id }, data: { ordinal: a.position } });
      }
    }
    await tx.articleVersion.createMany({
      data: articles.map((a) => ({
        articleId: byKey.get(a.key)!.id,
        legalActVersionId: versionId,
        derivationId: derivation.id,
        heading: a.heading,
        content: a.content,
        contentHash: a.contentHash,
        paragraphs: a.paragraphs as unknown as Prisma.InputJsonValue,
        position: a.position,
      })),
    });
  }

  if (derived.issues.length) {
    await tx.validationError.createMany({
      data: derived.issues.map((i) => ({
        legalActId,
        legalActVersionId: versionId,
        derivationId: derivation.id,
        rawSourceDocumentId: args.rawSourceDocumentId,
        ruleCode: i.ruleCode,
        severity: i.severity,
        message: i.message,
        ...(i.details ? { details: i.details as Prisma.InputJsonValue } : {}),
      })),
    });
  }

  const version = await tx.legalActVersion.findUniqueOrThrow({ where: { id: versionId }, select: { currentDerivationId: true } });
  if (version.currentDerivationId) {
    await tx.derivation.update({ where: { id: version.currentDerivationId }, data: { supersededAt: args.now } });
    await tx.validationError.updateMany({
      where: { derivationId: version.currentDerivationId, resolvedAt: null },
      data: { resolvedAt: args.now },
    });
  }
  await tx.legalActVersion.update({
    where: { id: versionId },
    data: { currentDerivationId: derivation.id, validFrom: isoToDate(derived.output.version.validFrom) },
  });
  return { id: derivation.id };
}

export function isoToDate(iso: string | null): Date | null {
  return iso ? new Date(`${iso}T00:00:00.000Z`) : null;
}

/** LegalAct columns set from a derivation. Never includes slug or identity columns. */
export function actMetadataData(meta: DerivedActMetadata, sourceUrl: string, publicationId: string | null) {
  return {
    sourceUrl,
    actType: meta.actType,
    rawActType: meta.rawActType,
    actNumber: meta.actNumber,
    actYear: meta.actYear,
    actDate: isoToDate(meta.actDate),
    title: meta.title,
    issuingAuthority: meta.issuingAuthority,
    publicationId,
    publicationDate: isoToDate(meta.publication?.date ?? null),
    entryIntoForceDate: isoToDate(meta.entryIntoForceDate),
    entryIntoForceDateSource: meta.entryIntoForceDateSource,
  };
}

export async function upsertPublication(tx: Tx, meta: DerivedActMetadata): Promise<string | null> {
  const p = meta.publication;
  if (!p) return null;
  const date = isoToDate(p.date)!;
  const pub = await tx.officialPublication.upsert({
    where: { name_number_publicationDate: { name: p.name, number: p.number, publicationDate: date } },
    create: { name: p.name, part: p.part, number: p.number, publicationDate: date },
    update: {},
  });
  return pub.id;
}

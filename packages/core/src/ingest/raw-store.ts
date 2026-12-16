import type { Db, Prisma, RawDocumentKind, RawSourceDocument } from "@lege/db";
import { sha256 } from "../hash.js";

export interface StoreRawArgs {
  sourceId: string;
  kind: RawDocumentKind;
  sourceKey: string;
  body: string;
  fetchedAt: Date;
  httpStatus?: number | null;
  contentType?: string | null;
  requestFingerprint?: string | null;
  requestSummary?: Prisma.InputJsonValue | null;
  parentId?: string | null;
  importJobId?: string | null;
}

/**
 * Stores a raw payload once per (source, key, hash). Returns the existing row
 * when the identical payload was stored before. Runs outside any ingestion
 * transaction on purpose: the raw evidence must survive later failures.
 */
export async function storeRawDocument(db: Db, args: StoreRawArgs): Promise<{ doc: RawSourceDocument; created: boolean }> {
  const contentHash = sha256(args.body);
  const where = { sourceId_sourceKey_contentHash: { sourceId: args.sourceId, sourceKey: args.sourceKey, contentHash } };
  const existing = await db.rawSourceDocument.findUnique({ where });
  if (existing) return { doc: existing, created: false };
  try {
    const doc = await db.rawSourceDocument.create({
      data: {
        sourceId: args.sourceId,
        kind: args.kind,
        sourceKey: args.sourceKey,
        body: args.body,
        contentHash,
        byteLength: Buffer.byteLength(args.body, "utf8"),
        fetchedAt: args.fetchedAt,
        httpStatus: args.httpStatus ?? null,
        contentType: args.contentType ?? null,
        requestFingerprint: args.requestFingerprint ?? null,
        ...(args.requestSummary ? { requestSummary: args.requestSummary } : {}),
        parentId: args.parentId ?? null,
        importJobId: args.importJobId ?? null,
      },
    });
    return { doc, created: true };
  } catch (err) {
    // Lost a race with a concurrent identical insert.
    if ((err as { code?: string }).code === "P2002") {
      const doc = await db.rawSourceDocument.findUniqueOrThrow({ where });
      return { doc, created: false };
    }
    throw err;
  }
}

export async function markRawParsed(db: Db, id: string): Promise<void> {
  await db.rawSourceDocument.updateMany({ where: { id, parseStatus: { not: "PARSED" } }, data: { parseStatus: "PARSED", parseError: null } });
}

export async function markRawFailed(db: Db, id: string, error: string): Promise<void> {
  await db.rawSourceDocument.update({ where: { id }, data: { parseStatus: "FAILED", parseError: error.slice(0, 4000) } });
}

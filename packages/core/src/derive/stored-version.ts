import type { LegalActVersion, Prisma } from "@lege/db";
import { parseLegiFragment } from "../providers/just-ro/soap-parser.js";
import { deriveRecord, type Derived } from "./derive.js";

type Tx = Prisma.TransactionClient;

const MAX_CORRECTION_CHAIN = 50;

export type StoredDerivation =
  | { ok: true; derived: Derived; rawSourceDocumentId: string }
  | { ok: false; reason: "no-raw" };

/**
 * Derives a stored version again, from what is in the database only.
 * - Source versions: their own stored ACT_RECORD fragment.
 * - Manual corrections: the source record of the nearest source version they
 *   are based on (for metadata), with the correction's own text. Never
 *   authoritative: a corrected text is not what the source returned.
 */
export async function deriveStoredVersion(
  tx: Tx,
  version: Pick<LegalActVersion, "id" | "kind" | "originalContent" | "rawSourceDocumentId" | "basedOnVersionId">,
  ctx: { authoritative: boolean; now: Date },
): Promise<StoredDerivation> {
  if (version.kind !== "MANUAL_CORRECTION") {
    if (!version.rawSourceDocumentId) return { ok: false, reason: "no-raw" };
    const raw = await tx.rawSourceDocument.findUniqueOrThrow({ where: { id: version.rawSourceDocumentId }, select: { body: true } });
    return { ok: true, derived: deriveRecord(parseLegiFragment(raw.body), ctx), rawSourceDocumentId: version.rawSourceDocumentId };
  }
  const root = await sourceAncestor(tx, version.basedOnVersionId);
  if (!root?.rawSourceDocumentId) return { ok: false, reason: "no-raw" };
  const raw = await tx.rawSourceDocument.findUniqueOrThrow({ where: { id: root.rawSourceDocumentId }, select: { body: true } });
  const record = { ...parseLegiFragment(raw.body), rawText: version.originalContent };
  return {
    ok: true,
    derived: deriveRecord(record, { authoritative: false, now: ctx.now, kind: "MANUAL_CORRECTION" }),
    rawSourceDocumentId: root.rawSourceDocumentId,
  };
}

/** Follows basedOnVersionId until a version that came from a source. */
export async function sourceAncestor(
  tx: Tx,
  versionId: string | null,
): Promise<Pick<LegalActVersion, "id" | "rawSourceDocumentId" | "kind"> | null> {
  let id = versionId;
  for (let hops = 0; id && hops < MAX_CORRECTION_CHAIN; hops++) {
    const v = await tx.legalActVersion.findUniqueOrThrow({
      where: { id },
      select: { id: true, kind: true, rawSourceDocumentId: true, basedOnVersionId: true },
    });
    if (v.kind !== "MANUAL_CORRECTION") return v;
    id = v.basedOnVersionId;
  }
  return null;
}

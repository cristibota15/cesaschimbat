import type { Db, Prisma } from "@lege/db";
import { sha256 } from "../hash.js";
import { storeRawDocument } from "../ingest/raw-store.js";
import type { Logger } from "../logger.js";
import { type DocumentPageClient, JUST_RO_BASE_URL, JUST_RO_HTML_SOURCE_CODE } from "../providers/just-ro/document-page.js";
import { foldForMatching } from "../text/normalize.js";
import { compareDates, formatIso, toUtcDate, type CalendarDate } from "../text/romanian-dates.js";
import { consolidatedCodes, type WatchedActSpec } from "../watch/scope.js";
import { resolveWatchedRecords } from "../watch/watch-store.js";
import { parseConsolidatedPage, type ConsolidatedPage, type ConsolidationEntry, type Unit } from "./page.js";
import { consolidatedArticles, findProvision, latestChanges, unitText, type ConsolidatedArticleData } from "./provisions.js";

/**
 * Keeps the consolidated form of each code up to date.
 *
 * One request per code reads the text record's page. A new consolidation is
 * stored with its articles and, for every provision, its last change. The text
 * before that change comes from the consolidation preceding the change: read
 * from the database when stored, otherwise fetched within `maxHistoryPages`.
 * Changes still without an old text stay PENDING for the next run.
 */

export interface ConsolidatedSyncArgs {
  db: Db;
  client: DocumentPageClient;
  /** Only this code; default: every code. */
  watchKey?: string;
  /** Earlier consolidations that may be fetched in this run, for all codes together. */
  maxHistoryPages?: number;
  logger?: Logger;
  signal?: AbortSignal;
  now?: () => Date;
}

export interface ConsolidatedCodeSummary {
  watchKey: string;
  /** "older-page": the portal showed an earlier consolidation than the stored one; nothing was changed. */
  status: "created" | "unchanged" | "older-page" | "no-record" | "failed";
  asOf: string | null;
  articles: number;
  changes: number;
  pendingOldTexts: number;
  historyPagesFetched: number;
  error?: string;
}

export interface ConsolidatedSyncSummary {
  codes: ConsolidatedCodeSummary[];
}

export async function ensureJustRoHtmlSource(db: Db) {
  return db.legislativeSource.upsert({
    where: { code: JUST_RO_HTML_SOURCE_CODE },
    create: {
      code: JUST_RO_HTML_SOURCE_CODE,
      name: "Portal Legislativ — forme consolidate (pagini DetaliiDocument)",
      baseUrl: JUST_RO_BASE_URL,
      // Consolidated forms are unofficial reproductions (portal terms).
      authoritative: false,
    },
    update: {},
  });
}

/** The record whose page shows the consolidated form: the code or norms text record, not the enacting act. */
async function textRecord(db: Db, spec: WatchedActSpec) {
  const records = await resolveWatchedRecords(db, spec);
  let textRecordIds = records.filter((r) => r.actType === "COD" || r.actType === "NORMA").map((r) => r.id);
  // Without a separate text record the enacting act's page may hold the code; `minArticles` tells whether it does.
  if (!textRecordIds.length && spec.minArticles) textRecordIds = records.map((r) => r.id);
  if (!textRecordIds.length) return null;
  // A republished code has two records; the later one is kept up to date.
  return db.legalAct.findFirst({
    where: { id: { in: textRecordIds } },
    orderBy: [{ publicationDate: { sort: "desc", nulls: "last" } }, { createdAt: "asc" }],
    select: { id: true, slug: true, sourceIdentifier: true },
  });
}

/** Codes whose own text record has not been imported yet; their `seeds` bring it. */
export async function codesWithoutRecord(db: Db): Promise<WatchedActSpec[]> {
  const out: WatchedActSpec[] = [];
  for (const spec of consolidatedCodes()) if (!(await textRecord(db, spec))) out.push(spec);
  return out;
}

/**
 * Version of how articles, keys and changes are read from a page. Part of the
 * stored hash, so raising it stores the current page again, read the new way.
 * 2: letters nested in their alineat; norms points; annexes named by title.
 * 3: a note that follows the unit it names belongs to that unit.
 * 4: points without a dot ("120"); a note naming the whole article belongs to it.
 * 5: "Alin. (9) al art. 97" notes; a point's alineat (1) written in its body is a unit.
 * 6: "Titlul articolului N" notes belong to the article.
 */
export const CONSOLIDATED_READER_VERSION = 6;

function structureHash(page: ConsolidatedPage): string {
  return sha256(JSON.stringify({ reader: CONSOLIDATED_READER_VERSION, documentId: page.documentId, asOf: page.asOf, units: page.units }));
}

/** "12-14, 90" for the numbers absent between 1 and the highest article read; shows what a misread page lost. */
export function missingNumbers(keys: string[], maxRanges = 25): string {
  const have = new Set(keys.map(Number).filter(Number.isInteger));
  const max = Math.max(0, ...have);
  const ranges: string[] = [];
  for (let n = 1; n <= max; n++) {
    if (have.has(n)) continue;
    const from = n;
    while (n < max && !have.has(n + 1)) n++;
    ranges.push(from === n ? `${n}` : `${from}-${n}`);
  }
  return `${ranges.slice(0, maxRanges).join(", ") || "none"}${ranges.length > maxRanges ? ", …" : ""} (highest ${max})`;
}

function iso(d: CalendarDate | null): string | null {
  return d ? formatIso(d) : null;
}

function fromDate(d: Date): CalendarDate {
  return { year: d.getUTCFullYear(), month: d.getUTCMonth() + 1, day: d.getUTCDate() };
}

/** The consolidation in force just before `date`: the newest entry dated earlier. */
export function consolidationBefore(history: ConsolidationEntry[], date: CalendarDate): ConsolidationEntry | null {
  let best: ConsolidationEntry | null = null;
  for (const h of history) {
    if (compareDates(h.date, date) >= 0) continue;
    if (!best || compareDates(h.date, best.date) > 0) best = h;
  }
  return best;
}

function articleRow(a: ConsolidatedArticleData, position: number, lastChangedAt: CalendarDate | null) {
  const text = unitText(a.unit);
  return {
    articleKey: a.key,
    kind: a.kind,
    position,
    label: a.label,
    title: a.title,
    divisions: a.divisions as Prisma.InputJsonValue,
    body: a.unit as unknown as Prisma.InputJsonValue,
    text,
    searchText: foldForMatching(`${a.label} ${a.title} ${text}`),
    lastChangedAt: lastChangedAt ? toUtcDate(lastChangedAt) : null,
  };
}

export async function syncConsolidatedForms(args: ConsolidatedSyncArgs): Promise<ConsolidatedSyncSummary> {
  const { db, client, logger } = args;
  const now = args.now ?? (() => new Date());
  const source = await ensureJustRoHtmlSource(db);
  const specs = consolidatedCodes().filter((s) => !args.watchKey || s.key === args.watchKey);
  const budget = { left: args.maxHistoryPages ?? 2 };
  const codes: ConsolidatedCodeSummary[] = [];

  for (const spec of specs) {
    const summary: ConsolidatedCodeSummary = { watchKey: spec.key, status: "unchanged", asOf: null, articles: 0, changes: 0, pendingOldTexts: 0, historyPagesFetched: 0 };
    codes.push(summary);
    try {
      const record = await textRecord(db, spec);
      if (!record) {
        summary.status = "no-record";
        continue;
      }
      const fetched = await client.fetchPage(record.sourceIdentifier, args.signal);
      const page = parseConsolidatedPage(fetched.body);
      if (!page.asOf) throw new Error("the page lists no consolidation date");
      summary.asOf = iso(page.asOf);
      const read = consolidatedArticles(page).filter((a) => a.kind === "ARTICLE");
      if (spec.minArticles && read.length < spec.minArticles) {
        throw new Error(`only ${read.length} articles read, at least ${spec.minArticles} expected; missing: ${missingNumbers(read.map((a) => a.key))}`);
      }
      // The portal sometimes serves an earlier consolidation at the same address
      // (Codul fiscal, 2026-12-29). A newer text is never replaced by an older one.
      const newest = await db.consolidatedText.findFirst({ where: { watchKey: spec.key }, orderBy: [{ asOf: "desc" }, { lastCheckedAt: "desc" }], select: { id: true, asOf: true, isCurrent: true } });
      if (newest && toUtcDate(page.asOf) < newest.asOf) {
        summary.status = "older-page";
        if (!newest.isCurrent) {
          await db.$transaction([
            db.consolidatedText.updateMany({ where: { watchKey: spec.key, isCurrent: true }, data: { isCurrent: false } }),
            db.consolidatedText.update({ where: { id: newest.id }, data: { isCurrent: true } }),
          ]);
        }
        logger?.warn({ watchKey: spec.key, shown: summary.asOf, stored: newest.asOf.toISOString().slice(0, 10), restored: !newest.isCurrent }, "the portal shows an older consolidation; the newest stored one is used");
        continue;
      }
      const hash = structureHash(page);
      const existing = await db.consolidatedText.findUnique({ where: { watchKey_contentHash: { watchKey: spec.key, contentHash: hash } } });
      let textId: string;
      if (existing) {
        await db.$transaction([
          db.consolidatedText.updateMany({ where: { watchKey: spec.key, isCurrent: true, id: { not: existing.id } }, data: { isCurrent: false } }),
          db.consolidatedText.update({ where: { id: existing.id }, data: { lastCheckedAt: now(), isCurrent: true } }),
        ]);
        textId = existing.id;
      } else {
        const { doc: raw } = await storeRawDocument(db, {
          sourceId: source.id,
          kind: "DOCUMENT_PAGE",
          // Keyed by the consolidation shown, so a later consolidation can read it as "before".
          sourceKey: `consolidation:${page.documentId ?? record.sourceIdentifier}`,
          body: fetched.body,
          fetchedAt: fetched.fetchedAt,
          httpStatus: fetched.httpStatus,
          contentType: fetched.contentType,
          requestSummary: { url: fetched.url, page: record.sourceIdentifier },
        });
        textId = await storeConsolidation(db, { spec, record, page, hash, sourceId: source.id, rawId: raw.id, fetchedAt: fetched.fetchedAt, now: now() });
        summary.status = "created";
        logger?.info({ watchKey: spec.key, asOf: summary.asOf }, "new consolidated form stored");
      }
      summary.historyPagesFetched = await fillOldTexts({ db, client, sourceId: source.id, textId, budget, logger, signal: args.signal, currentPage: page, currentDocumentId: page.documentId });
      const stored = await db.consolidatedText.findUniqueOrThrow({ where: { id: textId }, select: { articleCount: true, changeCount: true, pendingOldTexts: true } });
      summary.articles = stored.articleCount;
      summary.changes = stored.changeCount;
      summary.pendingOldTexts = stored.pendingOldTexts;
    } catch (err) {
      if (args.signal?.aborted) throw err;
      summary.status = "failed";
      summary.error = err instanceof Error ? err.message : String(err);
      logger?.warn({ watchKey: spec.key, err: summary.error }, "consolidated form sync failed");
    }
  }
  return { codes };
}

async function storeConsolidation(
  db: Db,
  a: {
    spec: WatchedActSpec;
    record: { id: string; sourceIdentifier: string };
    page: ConsolidatedPage;
    hash: string;
    sourceId: string;
    rawId: string;
    fetchedAt: Date;
    now: Date;
  },
): Promise<string> {
  const articles = consolidatedArticles(a.page);
  const changes = articles.flatMap(latestChanges);
  const lastByArticle = new Map<string, CalendarDate>();
  for (const c of changes) {
    const prev = lastByArticle.get(c.articleKey);
    if (!prev || compareDates(c.note.date, prev) > 0) lastByArticle.set(c.articleKey, c.note.date);
  }
  const preamble = a.page.units.filter((u) => u.kind === "PAR").map((u) => unitText(u));

  return db.$transaction(
    async (tx) => {
      await tx.consolidatedText.updateMany({ where: { watchKey: a.spec.key, isCurrent: true }, data: { isCurrent: false } });
      const text = await tx.consolidatedText.create({
        data: {
          watchKey: a.spec.key,
          legalActId: a.record.id,
          sourceId: a.sourceId,
          pageId: a.record.sourceIdentifier,
          documentId: a.page.documentId,
          asOf: toUtcDate(a.page.asOf!),
          title: a.page.title,
          subtitle: a.page.subtitle,
          history: a.page.history.map((h) => ({ documentId: h.documentId ?? a.page.documentId, date: formatIso(h.date) })) as Prisma.InputJsonValue,
          preamble: preamble as Prisma.InputJsonValue,
          contentHash: a.hash,
          articleCount: articles.length,
          changeCount: changes.length,
          pendingOldTexts: changes.length,
          isCurrent: true,
          rawSourceDocumentId: a.rawId,
          fetchedAt: a.fetchedAt,
          lastCheckedAt: a.now,
        },
      });
      for (let i = 0; i < articles.length; i += 100) {
        await tx.consolidatedArticle.createMany({
          data: articles.slice(i, i + 100).map((art, j) => ({ ...articleRow(art, i + j, lastByArticle.get(art.key) ?? null), consolidatedTextId: text.id })),
        });
      }
      const rows = changes.map((c) => ({
        consolidatedTextId: text.id,
        articleKey: c.articleKey,
        provisionKey: c.provisionKey,
        label: c.label,
        position: c.position,
        op: c.details.op,
        effectiveDate: toUtcDate(c.note.date),
        note: c.note.text,
        byActHeading: c.details.byAct?.heading ?? null,
        byActType: c.details.byAct?.actType ?? null,
        byActNumber: c.details.byAct?.number ?? null,
        byActDate: c.details.byAct ? toUtcDate(c.details.byAct.date) : null,
        publicationNumber: c.details.publication?.number ?? null,
        publicationDate: c.details.publication ? toUtcDate(c.details.publication.date) : null,
        newText: c.newText,
        oldStatus: "PENDING",
      }));
      for (let i = 0; i < rows.length; i += 200) await tx.consolidatedChange.createMany({ data: rows.slice(i, i + 200) });
      await linkAmendingActs(tx, text.id);
      return text.id;
    },
    { timeout: 120_000 },
  );
}

/** Points each change at the amending act when that act is in the database (same type, number and date). */
async function linkAmendingActs(tx: Prisma.TransactionClient, textId: string): Promise<void> {
  await tx.$executeRaw`
    UPDATE "ConsolidatedChange" c SET "byActId" = a.id
    FROM "LegalAct" a
    WHERE c."consolidatedTextId" = ${textId}::uuid
      AND c."byActType" = a."actType" AND c."byActNumber" = a."actNumber" AND c."byActDate" = a."actDate"`;
}

/** Re-links changes of every current consolidation; run after new acts are imported. */
export async function relinkConsolidatedChanges(db: Db): Promise<void> {
  const current = await db.consolidatedText.findMany({ where: { isCurrent: true }, select: { id: true } });
  for (const t of current) await db.$transaction((tx) => linkAmendingActs(tx, t.id));
}

interface FillArgs {
  db: Db;
  client: DocumentPageClient;
  sourceId: string;
  textId: string;
  budget: { left: number };
  logger?: Logger | undefined;
  signal?: AbortSignal | undefined;
  currentPage: ConsolidatedPage;
  currentDocumentId: string | null;
}

/** Reads the text before each change from the consolidation preceding it. Returns how many pages were fetched. */
async function fillOldTexts(a: FillArgs): Promise<number> {
  const { db } = a;
  const pending = await db.consolidatedChange.findMany({
    where: { consolidatedTextId: a.textId, oldStatus: "PENDING" },
    select: { id: true, articleKey: true, provisionKey: true, op: true, effectiveDate: true },
  });
  if (!pending.length) return 0;
  const history = a.currentPage.history.map((h) => ({ ...h, documentId: h.documentId ?? a.currentDocumentId }));

  // Group by the consolidation to read; newest first, so recent changes are filled first.
  const groups = new Map<string, { entry: ConsolidationEntry; changes: typeof pending }>();
  const noEarlier: typeof pending = [];
  for (const c of pending) {
    const before = consolidationBefore(history, fromDate(c.effectiveDate));
    if (!before?.documentId) {
      noEarlier.push(c);
      continue;
    }
    const g = groups.get(before.documentId) ?? { entry: before, changes: [] };
    g.changes.push(c);
    groups.set(before.documentId, g);
  }
  if (noEarlier.length) {
    await db.consolidatedChange.updateMany({
      where: { id: { in: noEarlier.filter((c) => c.op !== "INSERTED").map((c) => c.id) } },
      data: { oldStatus: "NOT_FOUND" },
    });
    await db.consolidatedChange.updateMany({ where: { id: { in: noEarlier.filter((c) => c.op === "INSERTED").map((c) => c.id) } }, data: { oldStatus: "NEW_PROVISION" } });
  }

  let fetched = 0;
  const ordered = [...groups.values()].sort((x, y) => compareDates(y.entry.date, x.entry.date));
  for (const g of ordered) {
    const documentId = g.entry.documentId!;
    const sourceKey = `consolidation:${documentId}`;
    let body = (await db.rawSourceDocument.findFirst({ where: { sourceKey }, orderBy: { fetchedAt: "desc" }, select: { body: true } }))?.body ?? null;
    if (!body) {
      if (a.budget.left <= 0) continue;
      a.budget.left--;
      const page = await a.client.fetchPage(documentId, a.signal);
      fetched++;
      await storeRawDocument(db, {
        sourceId: a.sourceId,
        kind: "DOCUMENT_PAGE",
        sourceKey,
        body: page.body,
        fetchedAt: page.fetchedAt,
        httpStatus: page.httpStatus,
        contentType: page.contentType,
        requestSummary: { url: page.url, consolidation: formatIso(g.entry.date) },
      });
      body = page.body;
    }
    let earlier: Map<string, ConsolidatedArticleData>;
    try {
      earlier = new Map(consolidatedArticles(parseConsolidatedPage(body)).map((x) => [x.key, x]));
    } catch (err) {
      a.logger?.warn({ documentId, err: err instanceof Error ? err.message : String(err) }, "earlier consolidation could not be read");
      continue;
    }
    const oldAsOf = toUtcDate(g.entry.date);
    for (const c of g.changes) {
      const article = earlier.get(c.articleKey);
      const unit: Unit | null = article ? findProvision(article, c.provisionKey) : null;
      const data = unit
        ? { oldStatus: "FOUND", oldText: unitText(unit), oldAsOf, oldDocumentId: documentId }
        : { oldStatus: c.op === "INSERTED" ? "NEW_PROVISION" : "NOT_FOUND", oldAsOf, oldDocumentId: documentId };
      await db.consolidatedChange.update({ where: { id: c.id }, data });
    }
  }
  const left = await db.consolidatedChange.count({ where: { consolidatedTextId: a.textId, oldStatus: "PENDING" } });
  await db.consolidatedText.update({ where: { id: a.textId }, data: { pendingOldTexts: left } });
  return fetched;
}

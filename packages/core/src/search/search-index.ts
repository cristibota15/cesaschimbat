import type { Db } from "@lege/db";
import type { Meilisearch } from "meilisearch";
import { foldForMatching } from "../text/normalize.js";

/**
 * Search documents are derived from Postgres and can be rebuilt at any time.
 * One document per act, one per article of the act's current derivation.
 */
export const ACTS_INDEX = "acts";
export const ARTICLES_INDEX = "articles";

/** Index names with an environment prefix (tests use their own indexes). */
export function searchIndexNames(prefix = ""): { acts: string; articles: string } {
  return { acts: `${prefix}${ACTS_INDEX}`, articles: `${prefix}${ARTICLES_INDEX}` };
}

/** Article text kept in the index; longer articles are cut (the page shows the full text). */
const MAX_ARTICLE_CHARS = 20_000;

export interface ActDocument {
  id: string;
  slug: string;
  title: string;
  titleFolded: string;
  commonName: string | null;
  actType: string;
  rawActType: string;
  actNumber: string | null;
  actYear: number | null;
  issuingAuthority: string | null;
  publicationDate: string | null;
  /** Unix seconds, for sorting and range filters. */
  publicationTs: number | null;
  validationStatus: string;
  isIndexable: boolean;
  versionKind: string | null;
  articleCount: number;
}

export interface ArticleDocument {
  id: string;
  actId: string;
  actSlug: string;
  actTitle: string;
  actType: string;
  actNumber: string | null;
  actYear: number | null;
  articleKey: string;
  heading: string;
  content: string;
  contentFolded: string;
  position: number;
  validationStatus: string;
  versionKind: string | null;
  versionSequence: number;
  /** Article version id: the exact stored row an answer can cite. */
  articleVersionId: string;
}

export async function configureSearchIndexes(client: Meilisearch, prefix = ""): Promise<void> {
  const names = searchIndexNames(prefix);
  // Creating an existing index yields a failed task, which is fine here.
  await client.createIndex(names.acts, { primaryKey: "id" }).waitTask({ timeout: 60_000 });
  await client.createIndex(names.articles, { primaryKey: "id" }).waitTask({ timeout: 60_000 });
  const acts = await client.index(names.acts).updateSettings({
    // Folded copies make "procedura" find "procedură" whatever the engine's own folding does.
    searchableAttributes: ["commonName", "title", "titleFolded", "rawActType", "actNumber", "issuingAuthority"],
    filterableAttributes: ["actType", "actYear", "validationStatus", "isIndexable", "versionKind", "publicationTs", "actNumber"],
    sortableAttributes: ["publicationTs", "actYear"],
    displayedAttributes: ["*"],
  });
  const articles = await client.index(names.articles).updateSettings({
    searchableAttributes: ["heading", "content", "contentFolded", "actTitle"],
    filterableAttributes: ["actId", "actType", "actYear", "validationStatus", "versionKind", "articleKey", "actNumber"],
    sortableAttributes: ["actYear", "position"],
    // contentFolded exists for matching only.
    displayedAttributes: [
      "id", "actId", "actSlug", "actTitle", "actType", "actNumber", "actYear", "articleKey", "heading", "content",
      "position", "validationStatus", "versionKind", "versionSequence", "articleVersionId",
    ],
  });
  await client.tasks.waitForTasks([acts.taskUid, articles.taskUid], { timeout: 60_000 });
}

/** Builds the search documents for one act from its current version and derivation. */
export async function buildActDocuments(db: Db, legalActId: string): Promise<{ act: ActDocument; articles: ArticleDocument[] } | null> {
  const act = await db.legalAct.findUnique({ where: { id: legalActId } });
  if (!act) return null;
  const version = act.currentVersionId
    ? await db.legalActVersion.findUnique({
        where: { id: act.currentVersionId },
        select: { kind: true, sequence: true, currentDerivationId: true },
      })
    : null;
  const avs = version?.currentDerivationId
    ? await db.articleVersion.findMany({
        where: { derivationId: version.currentDerivationId },
        orderBy: { position: "asc" },
        select: { id: true, heading: true, content: true, position: true, article: { select: { articleKey: true } } },
      })
    : [];
  const publicationDate = act.publicationDate ? act.publicationDate.toISOString().slice(0, 10) : null;
  return {
    act: {
      id: act.id,
      slug: act.slug,
      title: act.title,
      titleFolded: foldForMatching(act.title),
      commonName: act.commonName,
      actType: act.actType,
      rawActType: act.rawActType,
      actNumber: act.actNumber,
      actYear: act.actYear,
      issuingAuthority: act.issuingAuthority,
      publicationDate,
      publicationTs: act.publicationDate ? Math.floor(act.publicationDate.getTime() / 1000) : null,
      validationStatus: act.validationStatus,
      isIndexable: act.isIndexable,
      versionKind: version?.kind ?? null,
      articleCount: avs.length,
    },
    articles: avs.map((av) => {
      const content = av.content.length > MAX_ARTICLE_CHARS ? `${av.content.slice(0, MAX_ARTICLE_CHARS)} …` : av.content;
      return {
        id: av.id,
        actId: act.id,
        actSlug: act.slug,
        actTitle: act.title,
        actType: act.actType,
        actNumber: act.actNumber,
        actYear: act.actYear,
        articleKey: av.article.articleKey,
        heading: av.heading,
        content,
        contentFolded: foldForMatching(content),
        position: av.position,
        validationStatus: act.validationStatus,
        versionKind: version?.kind ?? null,
        versionSequence: version?.sequence ?? 0,
        articleVersionId: av.id,
      };
    }),
  };
}

export interface SearchSyncSummary {
  indexed: number;
  removed: number;
  remaining: number;
}

/**
 * Writes search documents for acts changed since they were last indexed.
 * Idempotent: an act is marked indexed only with the updatedAt it was read
 * at, so a change during indexing is picked up by the next run.
 */
export async function syncSearchIndex(
  db: Db,
  client: Meilisearch,
  opts: { limit?: number; legalActIds?: string[]; all?: boolean; prefix?: string } = {},
): Promise<SearchSyncSummary> {
  const names = searchIndexNames(opts.prefix);
  const limit = opts.limit ?? 200;
  const candidates = opts.legalActIds
    ? await db.legalAct.findMany({ where: { id: { in: opts.legalActIds } }, select: { id: true, updatedAt: true } })
    : opts.all
      ? await db.legalAct.findMany({ select: { id: true, updatedAt: true }, orderBy: { id: "asc" } })
      : await db.$queryRaw<Array<{ id: string; updatedAt: Date }>>`
          SELECT id, "updatedAt" FROM "LegalAct"
          WHERE "searchIndexedAt" IS NULL OR "searchIndexedAt" < "updatedAt"
          ORDER BY "updatedAt" ASC LIMIT ${limit}`;

  let indexed = 0;
  for (const c of candidates) {
    const docs = await buildActDocuments(db, c.id);
    if (!docs) continue;
    const tasks: number[] = [];
    // Replace the act's article set: articles absent from the current derivation must go.
    tasks.push((await client.index(names.articles).deleteDocuments({ filter: `actId = "${c.id}"` })).taskUid);
    if (docs.articles.length) {
      tasks.push((await client.index(names.articles).addDocuments(docs.articles)).taskUid);
    }
    tasks.push((await client.index(names.acts).addDocuments([docs.act])).taskUid);
    const done = await client.tasks.waitForTasks(tasks, { timeout: 120_000 });
    const failed = done.find((t) => t.status !== "succeeded");
    if (failed) throw new Error(`Search indexing failed for act ${c.id}: ${JSON.stringify(failed.error)}`);
    // Raw SQL so Prisma's @updatedAt does not move; only mark the state we indexed.
    await db.$executeRaw`UPDATE "LegalAct" SET "searchIndexedAt" = ${c.updatedAt} WHERE id = ${c.id}::uuid AND "updatedAt" = ${c.updatedAt}`;
    indexed++;
  }

  // Acts no longer in Postgres cannot exist (append-only), but a reset dev
  // database can leave documents behind; a full run removes them.
  let removed = 0;
  if (opts.all) {
    const ids = new Set((await db.legalAct.findMany({ select: { id: true } })).map((a) => a.id));
    const stale: string[] = [];
    let offset = 0;
    for (;;) {
      const page = await client.index(names.acts).getDocuments<{ id: string }>({ fields: ["id"], limit: 1000, offset });
      for (const d of page.results) if (!ids.has(d.id)) stale.push(d.id);
      if (page.results.length < 1000) break;
      offset += 1000;
    }
    for (const id of stale) {
      const t1 = await client.index(names.articles).deleteDocuments({ filter: `actId = "${id}"` });
      const t2 = await client.index(names.acts).deleteDocument(id);
      await client.tasks.waitForTasks([t1.taskUid, t2.taskUid], { timeout: 60_000 });
      removed++;
    }
  }

  const rows = await db.$queryRaw<Array<{ count: bigint }>>`
    SELECT count(*)::bigint AS count FROM "LegalAct" WHERE "searchIndexedAt" IS NULL OR "searchIndexedAt" < "updatedAt"`;
  return { indexed, removed, remaining: Number(rows[0]?.count ?? 0) };
}

import { foldForMatching, consolidatedCodes, FISCAL_SCOPE, keyedUnitTree, watchedAct, type ConsolidatedArticleKind, type Unit } from "@lege/core";
import type { Db } from "@lege/db";
import { Controller, Get, Inject, NotFoundException, Param, Query } from "@nestjs/common";
import { z } from "zod";
import { compareProvision } from "./compare.js";
import { DB } from "./infra.module.js";
import { ZodPipe } from "./zod.js";

/**
 * The codes as consolidated by legislatie.just.ro ("Forma consolidată").
 * Unofficial: every response carries the consolidation date and the source
 * page, and the web says the authentic text is the one in Monitorul Oficial.
 */

const CodeKey = z.string().regex(/^[a-z0-9-]{3,60}$/);
const ArticleKeyParam = z.string().trim().regex(/^[0-9A-Za-z^#-]{1,30}$/);
const ChangesQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).default(50),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  /** Only changes made by this amending act (LegalAct slug). */
  act: z.string().regex(/^[a-z0-9-]{1,120}$/).optional(),
});
const SearchQuery = z.object({
  q: z.string().trim().min(2).max(200),
  code: CodeKey.optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : null);

function historyOf(text: { history: unknown }): { date: string }[] {
  return Array.isArray(text.history) ? (text.history as { date?: unknown }[]).filter((h): h is { date: string } => typeof h.date === "string") : [];
}
const PORTAL = "https://legislatie.just.ro/Public/DetaliiDocument/";

type ChangeRow = {
  articleKey: string;
  provisionKey: string;
  label: string;
  op: string;
  effectiveDate: Date;
  note: string;
  byActHeading: string | null;
  byAct: { slug: string; title: string } | null;
  publicationNumber: string | null;
  publicationDate: Date | null;
  newText: string;
  oldText: string | null;
  oldStatus: string;
  oldAsOf: Date | null;
  oldDocumentId: string | null;
};

/** Longer than this between two listed consolidations, the portal skipped some. */
const HISTORY_GAP_DAYS = 180;

/**
 * The portal's consolidation history is not complete (Codul fiscal lists
 * none between December 2016 and January 2021). When the consolidation an
 * old text came from is followed by such a gap, later changes in the gap
 * are invisible: the "old" text may be older than the one just before the
 * change. Returns the next listed consolidation date so the web can say so.
 */
function gapAfter(history: { date: string }[], oldAsOf: Date | null): string | null {
  if (!oldAsOf) return null;
  const from = day(oldAsOf)!;
  const next = history
    .map((h) => h.date)
    .filter((d) => d > from)
    .sort()[0];
  if (!next) return null;
  const days = (Date.parse(next) - Date.parse(from)) / 86_400_000;
  return days > HISTORY_GAP_DAYS ? next : null;
}

function changeView(c: ChangeRow, withDiff: boolean, history: { date: string }[]) {
  return {
    articleKey: c.articleKey,
    provisionKey: c.provisionKey,
    label: c.label,
    op: c.op,
    effectiveDate: day(c.effectiveDate),
    note: c.note,
    byAct: c.byActHeading ? { heading: c.byActHeading, slug: c.byAct?.slug ?? null } : null,
    publication: c.publicationNumber ? { number: c.publicationNumber, date: day(c.publicationDate) } : null,
    newText: c.newText,
    oldText: c.oldText,
    oldStatus: c.oldStatus,
    oldAsOf: day(c.oldAsOf),
    oldSourceUrl: c.oldDocumentId ? `${PORTAL}${c.oldDocumentId}` : null,
    /** The next consolidation the portal lists after oldAsOf, when it skipped some in between. */
    oldGapUntil: gapAfter(history, c.oldAsOf),
    ...(withDiff ? { diff: c.oldStatus === "FOUND" ? compareProvision(c.oldText, c.newText) : null } : {}),
  };
}

const CHANGE_SELECT = {
  articleKey: true,
  provisionKey: true,
  label: true,
  op: true,
  effectiveDate: true,
  note: true,
  byActHeading: true,
  byAct: { select: { slug: true, title: true } },
  publicationNumber: true,
  publicationDate: true,
  newText: true,
  oldText: true,
  oldStatus: true,
  oldAsOf: true,
  oldDocumentId: true,
} as const;

@Controller("v1/codes")
export class CodesController {
  constructor(@Inject(DB) private readonly db: Db) {}

  private async current(key: string) {
    const spec = watchedAct(key);
    if (!spec) throw new NotFoundException({ error: "CODE_NOT_FOUND", message: "Codul nu este urmărit." });
    const text = await this.db.consolidatedText.findFirst({ where: { watchKey: key, isCurrent: true } });
    if (!text) throw new NotFoundException({ error: "CONSOLIDATION_NOT_FOUND", message: "Forma consolidată nu a fost încă preluată." });
    return { spec, text };
  }

  private codeView(spec: { key: string; commonName: string; group: string; citation: string }, text: Awaited<ReturnType<CodesController["current"]>>["text"]) {
    return {
      key: spec.key,
      commonName: spec.commonName,
      group: spec.group,
      citation: spec.citation,
      title: text.title,
      subtitle: text.subtitle,
      asOf: day(text.asOf),
      articleCount: text.articleCount,
      changeCount: text.changeCount,
      pendingOldTexts: text.pendingOldTexts,
      sourceUrl: `${PORTAL}${text.pageId}`,
      lastCheckedAt: text.lastCheckedAt.toISOString(),
    };
  }

  @Get()
  async list() {
    const specs = consolidatedCodes();
    const texts = await this.db.consolidatedText.findMany({ where: { isCurrent: true, watchKey: { in: specs.map((s) => s.key) } } });
    return {
      // The fiscal codes are always listed; another code appears once its text has been read.
      items: specs.filter((s) => s.scope === FISCAL_SCOPE || texts.some((t) => t.watchKey === s.key)).map((spec) => {
        const text = texts.find((t) => t.watchKey === spec.key);
        return text ? this.codeView(spec, text) : { key: spec.key, commonName: spec.commonName, group: spec.group, citation: spec.citation, asOf: null };
      }),
    };
  }

  /** Searches article text of the current consolidations: every word must appear. "art. 331" jumps to the article. */
  @Get("search")
  async search(@Query(new ZodPipe(SearchQuery)) q: z.infer<typeof SearchQuery>) {
    const specs = consolidatedCodes().filter((s) => !q.code || s.key === q.code);
    const texts = await this.db.consolidatedText.findMany({ where: { isCurrent: true, watchKey: { in: specs.map((s) => s.key) } }, select: { id: true, watchKey: true } });
    const codeOf = new Map(texts.map((t) => [t.id, t.watchKey]));
    const folded = foldForMatching(q.q);
    const direct = /^(?:art(?:icolul)?\.?\s*)(\d+(?:\s*\^\s*\d+)?)$/.exec(folded.trim());
    const words = folded
      .split(/[^a-z0-9^]+/)
      .filter((w) => w.length >= 2)
      .slice(0, 8);
    if (!words.length && !direct) return { query: q.q, items: [] };
    const rows = await this.db.consolidatedArticle.findMany({
      where: {
        consolidatedTextId: { in: texts.map((t) => t.id) },
        ...(direct
          ? { articleKey: direct[1]!.replace(/\s+/g, "") }
          : { AND: words.map((w) => ({ searchText: { contains: w } })) }),
      },
      select: { consolidatedTextId: true, articleKey: true, label: true, title: true, divisions: true, searchText: true, text: true, lastChangedAt: true, position: true },
      take: 400,
    });
    const scored = rows
      .map((r) => {
        let score = 0;
        for (const w of words) {
          let i = r.searchText.indexOf(w);
          while (i >= 0 && score < 200) {
            score++;
            i = r.searchText.indexOf(w, i + w.length);
          }
          if (foldForMatching(r.title).includes(w)) score += 20;
        }
        return { r, score };
      })
      .sort((a, b) => b.score - a.score || a.r.position - b.r.position)
      .slice(0, q.limit);
    return {
      query: q.q,
      items: scored.map(({ r }) => ({
        code: codeOf.get(r.consolidatedTextId)!,
        articleKey: r.articleKey,
        label: r.label,
        title: r.title,
        divisions: r.divisions as string[],
        lastChangedAt: day(r.lastChangedAt),
        snippet: snippet(r.text, words),
      })),
    };
  }

  @Get(":key")
  async get(@Param("key", new ZodPipe(CodeKey)) key: string) {
    const { spec, text } = await this.current(key);
    const articles = await this.db.consolidatedArticle.findMany({
      where: { consolidatedTextId: text.id },
      orderBy: { position: "asc" },
      select: { articleKey: true, kind: true, label: true, title: true, divisions: true, lastChangedAt: true },
    });
    const counts = await this.db.consolidatedChange.groupBy({ by: ["articleKey"], where: { consolidatedTextId: text.id }, _count: { _all: true } });
    const countOf = new Map(counts.map((c) => [c.articleKey, c._count._all]));
    return {
      ...this.codeView(spec, text),
      preamble: text.preamble as string[],
      articles: articles.map((a) => ({
        key: a.articleKey,
        kind: a.kind,
        label: a.label,
        title: a.title,
        divisions: a.divisions as string[],
        lastChangedAt: day(a.lastChangedAt),
        changeCount: countOf.get(a.articleKey) ?? 0,
      })),
    };
  }

  @Get(":key/changes")
  async changes(@Param("key", new ZodPipe(CodeKey)) key: string, @Query(new ZodPipe(ChangesQuery)) q: z.infer<typeof ChangesQuery>) {
    const { spec, text } = await this.current(key);
    const where = { consolidatedTextId: text.id, ...(q.act ? { byAct: { slug: q.act } } : {}) };
    const [total, rows] = await Promise.all([
      this.db.consolidatedChange.count({ where }),
      this.db.consolidatedChange.findMany({
        where,
        orderBy: [{ effectiveDate: "desc" }, { articleKey: "asc" }, { position: "asc" }],
        skip: (q.page - 1) * q.limit,
        take: q.limit,
        select: CHANGE_SELECT,
      }),
    ]);
    return { code: this.codeView(spec, text), total, page: q.page, limit: q.limit, items: rows.map((r) => changeView(r, true, historyOf(text))) };
  }

  @Get(":key/articles/:articleKey")
  async article(@Param("key", new ZodPipe(CodeKey)) key: string, @Param("articleKey") rawArticleKey: string) {
    const parsedKey = ArticleKeyParam.safeParse(rawArticleKey);
    if (!parsedKey.success) throw new NotFoundException({ error: "ARTICLE_NOT_FOUND", message: "Articolul nu există în forma consolidată." });
    const articleKey = parsedKey.data;
    const { spec, text } = await this.current(key);
    const article = await this.db.consolidatedArticle.findUnique({ where: { consolidatedTextId_articleKey: { consolidatedTextId: text.id, articleKey } } });
    if (!article) throw new NotFoundException({ error: "ARTICLE_NOT_FOUND", message: "Articolul nu există în forma consolidată." });
    const [changes, prev, next] = await Promise.all([
      this.db.consolidatedChange.findMany({ where: { consolidatedTextId: text.id, articleKey }, orderBy: { position: "asc" }, select: CHANGE_SELECT }),
      this.db.consolidatedArticle.findFirst({ where: { consolidatedTextId: text.id, position: { lt: article.position } }, orderBy: { position: "desc" }, select: { articleKey: true, label: true } }),
      this.db.consolidatedArticle.findFirst({ where: { consolidatedTextId: text.id, position: { gt: article.position } }, orderBy: { position: "asc" }, select: { articleKey: true, label: true } }),
    ]);
    return {
      code: this.codeView(spec, text),
      article: {
        key: article.articleKey,
        kind: article.kind,
        label: article.label,
        title: article.title,
        divisions: article.divisions as string[],
        lastChangedAt: day(article.lastChangedAt),
        // Every unit carries its provision key, matching changes[].provisionKey.
        body: keyedUnitTree({ key: article.articleKey, kind: article.kind as ConsolidatedArticleKind, label: article.label, unit: article.body as unknown as Unit }),
      },
      changes: changes.map((c) => changeView(c, true, historyOf(text))),
      prev: prev ? { key: prev.articleKey, label: prev.label } : null,
      next: next ? { key: next.articleKey, label: next.label } : null,
    };
  }
}

/** Up to ~240 characters around the first matched word. */
function snippet(text: string, words: string[]): string {
  const folded = foldForMatching(text);
  let at = -1;
  for (const w of words) {
    const i = folded.indexOf(w);
    if (i >= 0 && (at < 0 || i < at)) at = i;
  }
  const flat = (s: string) => s.replace(/\s+/g, " ").trim();
  if (at < 0) return flat(text.slice(0, 240));
  const start = Math.max(0, at - 80);
  return `${start > 0 ? "… " : ""}${flat(text.slice(start, start + 240))}${start + 240 < text.length ? " …" : ""}`;
}

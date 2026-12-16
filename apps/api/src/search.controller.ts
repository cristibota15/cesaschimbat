import { searchIndexNames } from "@lege/core";
import { Controller, Get, Inject, Query, ServiceUnavailableException } from "@nestjs/common";
import type { Meilisearch } from "meilisearch";
import { z } from "zod";
import { ACT_TYPES } from "./acts.controller.js";
import { API_CONFIG, type ApiConfig } from "./config.js";
import { SEARCH } from "./infra.module.js";
import { ZodPipe } from "./zod.js";

const STATUSES = ["PENDING", "VERIFIED", "REQUIRES_REVIEW", "CONFLICTING_SOURCES", "POTENTIALLY_OUTDATED", "FAILED_VALIDATION"] as const;

const SearchQuery = z.object({
  q: z.string().trim().min(1).max(200),
  scope: z.enum(["acts", "articles"]).default("articles"),
  type: z.enum(ACT_TYPES).optional(),
  year: z.coerce.number().int().min(1800).max(2100).optional(),
  status: z.enum(STATUSES).optional(),
  actId: z.uuid().optional(),
  page: z.coerce.number().int().min(1).max(100).default(1),
  pageSize: z.coerce.number().int().min(1).max(50).default(20),
});

/**
 * Highlight markers. Control characters cannot occur in stored legal text, so
 * clients split on them and render marks as elements, never as HTML.
 */
export const HIGHLIGHT_START = "\u0001";
export const HIGHLIGHT_END = "\u0002";

@Controller("v1/search")
export class SearchController {
  private readonly indexes: { acts: string; articles: string };

  constructor(
    @Inject(SEARCH) private readonly search: Meilisearch | null,
    @Inject(API_CONFIG) config: ApiConfig,
  ) {
    this.indexes = searchIndexNames(config.MEILI_INDEX_PREFIX);
  }

  @Get()
  async query(@Query(new ZodPipe(SearchQuery)) q: z.infer<typeof SearchQuery>) {
    const search = this.search;
    if (!search) throw new ServiceUnavailableException({ error: "SEARCH_DISABLED", message: "Căutarea în acte nu este pornită pe acest server." });
    const filter = [
      q.type ? `actType = ${q.type}` : null,
      q.year ? `actYear = ${q.year}` : null,
      q.status ? `validationStatus = ${q.status}` : null,
      q.actId && q.scope === "articles" ? `actId = "${q.actId}"` : null,
    ].filter((f): f is string => f !== null);
    const common = {
      filter,
      page: q.page,
      hitsPerPage: q.pageSize,
      highlightPreTag: HIGHLIGHT_START,
      highlightPostTag: HIGHLIGHT_END,
    };
    try {
      if (q.scope === "acts") {
        const r = await search.index(this.indexes.acts).search(q.q, { ...common, attributesToHighlight: ["title"] });
        return {
          scope: q.scope,
          query: q.q,
          page: r.page,
          pageSize: r.hitsPerPage,
          total: r.totalHits,
          tookMs: r.processingTimeMs,
          hits: r.hits.map((h) => {
            const { _formatted, titleFolded: _t, ...doc } = h as Record<string, unknown> & { _formatted?: { title?: string } };
            return { ...doc, titleHighlighted: _formatted?.title ?? (doc["title"] as string) };
          }),
        };
      }
      const r = await search.index(this.indexes.articles).search(q.q, {
        ...common,
        attributesToRetrieve: ["id", "actId", "actSlug", "actTitle", "actType", "actNumber", "actYear", "articleKey", "heading", "validationStatus", "versionKind", "versionSequence", "articleVersionId"],
        attributesToCrop: ["content"],
        cropLength: 40,
        attributesToHighlight: ["content", "heading"],
      });
      return {
        scope: q.scope,
        query: q.q,
        page: r.page,
        pageSize: r.hitsPerPage,
        total: r.totalHits,
        tookMs: r.processingTimeMs,
        hits: r.hits.map((h) => {
          const { _formatted, ...doc } = h as Record<string, unknown> & { _formatted?: { content?: string } };
          return { ...doc, snippet: _formatted?.content ?? "" };
        }),
      };
    } catch (err) {
      throw new ServiceUnavailableException({ error: "SEARCH_UNAVAILABLE", message: err instanceof Error ? err.message : String(err) });
    }
  }
}

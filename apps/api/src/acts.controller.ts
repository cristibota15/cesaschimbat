import { API_CONFIG, type ApiConfig } from "./config.js";
import { actsForReference, amendmentView, FISCAL_SCOPE, resolveWatchedRecords, watchedActsInScope, ARTICLE_BEARING_TYPES, displayText, findTextRecord, normalizeDocumentText, parseActReferences, parseStructure } from "@lege/core";
import type { ActType, Db, Prisma, ValidationStatus } from "@lege/db";
import { Controller, Get, Inject, NotFoundException, Param, Query } from "@nestjs/common";
import { z } from "zod";
import { compareProvision, compareTexts } from "./compare.js";
import { DB } from "./infra.module.js";
import { ZodPipe } from "./zod.js";

export const ACT_TYPES = [
  "CONSTITUTIE", "COD", "LEGE", "LEGE_CONSTITUTIONALA", "ORDONANTA_URGENTA", "ORDONANTA", "HOTARARE_GUVERN",
  "HOTARARE", "DECRET", "DECRET_LEGE", "ORDIN", "DECIZIE", "DECIZIE_CCR", "REGULAMENT", "NORMA", "INSTRUCTIUNI",
  "METODOLOGIE", "RECTIFICARE", "ANEXA", "COMUNICAT", "OTHER",
] as const satisfies readonly ActType[];

const ListQuery = z.object({
  q: z.string().trim().min(2).max(200).optional(),
  type: z.enum(ACT_TYPES).optional(),
  number: z.string().regex(/^\d{1,6}$/).optional(),
  year: z.coerce.number().int().min(1800).max(2100).optional(),
  page: z.coerce.number().int().min(1).max(10_000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  // relevance: verified first, then by adoption date; published: newest
  // Monitorul Oficial date first; added: most recently discovered first.
  sort: z.enum(["relevance", "published", "added"]).default("relevance"),
});

const CompareQuery = z.object({
  from: z.coerce.number().int().min(1),
  to: z.coerce.number().int().min(1),
});
type DocumentBlock =
  | { kind: "article"; articleKey: string; heading: string; text: string; paragraphs: Prisma.JsonValue }
  | { kind: "preamble" | "division" | "article" | "annex" | "other"; text: string };
type TocEntry = { kind: "article"; articleKey: string; heading: string } | { kind: "division" | "annex"; text: string };
const DocumentQuery = z.object({ version: z.coerce.number().int().min(1).optional() });

const Key = z.string().trim().min(1).max(200);
const Sequence = z.coerce.number().int().min(1);
const ArticleKey = z.string().trim().regex(/^[0-9A-Za-z^#]{1,20}$/);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const actSummarySelect = {
  id: true,
  slug: true,
  actType: true,
  rawActType: true,
  actNumber: true,
  actYear: true,
  actDate: true,
  title: true,
  issuingAuthority: true,
  publicationDate: true,
  entryIntoForceDate: true,
  entryIntoForceDateSource: true,
  status: true,
  validationStatus: true,
  isIndexable: true,
  sourceUrl: true,
  lastFetchedAt: true,
  lastVerifiedAt: true,
} satisfies Prisma.LegalActSelect;

function day(d: Date | null): string | null {
  return d ? d.toISOString().slice(0, 10) : null;
}

/** Statuses for which the text must be shown with a warning. */
const UNVERIFIED: ValidationStatus[] = ["PENDING", "REQUIRES_REVIEW", "CONFLICTING_SOURCES", "POTENTIALLY_OUTDATED", "FAILED_VALIDATION"];

@Controller("v1/acts")
export class ActsController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  /** With CATALOG_SCOPE=fiscal: the codes' own records and the acts that touch them. */
  private async scopeFilter(): Promise<Prisma.LegalActWhereInput> {
    if (this.config.CATALOG_SCOPE === "all") return {};
    const watchedIds = (await Promise.all(watchedActsInScope(FISCAL_SCOPE).map((spec) => resolveWatchedRecords(this.db, spec)))).flat().map((r) => r.id);
    return { OR: [{ watchMatches: { some: {} } }, { id: { in: watchedIds } }] };
  }

  @Get()
  async list(@Query(new ZodPipe(ListQuery)) query: z.infer<typeof ListQuery>) {
    const where: Prisma.LegalActWhereInput = {
      ...(await this.scopeFilter()),
      ...(query.type ? { actType: query.type } : {}),
      ...(query.number ? { actNumber: query.number } : {}),
      ...(query.year ? { actYear: query.year } : {}),
      ...(query.q ? { title: { contains: query.q, mode: "insensitive" } } : {}),
    };
    const [total, items] = await Promise.all([
      this.db.legalAct.count({ where }),
      this.db.legalAct.findMany({
        where,
        select: actSummarySelect,
        orderBy:
          query.sort === "published"
            ? [{ publicationDate: { sort: "desc", nulls: "last" } }, { id: "asc" }]
            : query.sort === "added"
              ? [{ firstDiscoveredAt: "desc" }, { id: "asc" }]
              : // Verified first, then newest.
                [{ isIndexable: "desc" }, { actDate: { sort: "desc", nulls: "last" } }, { id: "asc" }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
    ]);
    return {
      page: query.page,
      pageSize: query.pageSize,
      total,
      items: items.map((a) => this.summary(a)),
    };
  }

  @Get(":key")
  async get(@Param("key", new ZodPipe(Key)) key: string) {
    const act = await this.findAct(key);
    const current = act.currentVersionId
      ? await this.db.legalActVersion.findUnique({
          where: { id: act.currentVersionId },
          select: {
            id: true,
            sequence: true,
            kind: true,
            contentHash: true,
            validationStatus: true,
            fetchedAt: true,
            sourceEffectiveDate: true,
            // Articles and issues come from the derivation currently shown for this text.
            currentDerivation: {
              select: {
                id: true,
                parserVersion: true,
                checkedParserVersion: true,
                createdAt: true,
                articleVersions: {
                  orderBy: { position: "asc" },
                  select: { heading: true, position: true, article: { select: { articleKey: true } } },
                },
              },
            },
          },
        })
      : null;
    const derivation = current?.currentDerivation ?? null;
    const [versionCount, openIssues, publication, textRecord] = await Promise.all([
      this.db.legalActVersion.count({ where: { legalActId: act.id } }),
      derivation
        ? this.db.validationError.findMany({
            where: { derivationId: derivation.id, severity: { not: "INFO" }, resolvedAt: null },
            select: { ruleCode: true, severity: true, message: true },
          })
        : [],
      act.publicationId ? this.db.officialPublication.findUnique({ where: { id: act.publicationId } }) : null,
      // A header-only record that names the record holding its text.
      derivation && derivation.articleVersions.length === 0 ? findTextRecord(this.db, act.id) : null,
    ]);
    return {
      ...this.summary(act),
      publication: publication
        ? { name: publication.name, part: publication.part, number: publication.number, date: day(publication.publicationDate) }
        : null,
      currentVersion: current
        ? {
            sequence: current.sequence,
            kind: current.kind,
            contentHash: current.contentHash,
            validationStatus: current.validationStatus,
            fetchedAt: current.fetchedAt.toISOString(),
            derivation: derivation
              ? {
                  parserVersion: derivation.parserVersion,
                  checkedParserVersion: derivation.checkedParserVersion,
                  createdAt: derivation.createdAt.toISOString(),
                }
              : null,
            tableOfContents: (derivation?.articleVersions ?? []).map((av) => ({ articleKey: av.article.articleKey, heading: av.heading })),
          }
        : null,
      versionCount,
      issues: openIssues,
      textRecord,
    };
  }

  @Get(":key/versions")
  async versions(@Param("key", new ZodPipe(Key)) key: string) {
    const act = await this.findAct(key);
    const versions = await this.db.legalActVersion.findMany({
      where: { legalActId: act.id },
      orderBy: { sequence: "asc" },
      select: { sequence: true, kind: true, contentHash: true, validationStatus: true, fetchedAt: true, supersededAt: true, validFrom: true, validTo: true, title: true },
    });
    return {
      actId: act.id,
      currentVersionId: act.currentVersionId,
      items: versions.map((v) => ({
        ...v,
        fetchedAt: v.fetchedAt.toISOString(),
        supersededAt: v.supersededAt?.toISOString() ?? null,
        validFrom: day(v.validFrom),
        validTo: day(v.validTo),
      })),
    };
  }

  @Get(":key/versions/:sequence")
  async version(@Param("key", new ZodPipe(Key)) key: string, @Param("sequence", new ZodPipe(Sequence)) sequence: number) {
    const act = await this.findAct(key);
    const v = await this.db.legalActVersion.findUnique({
      where: { legalActId_sequence: { legalActId: act.id, sequence } },
      select: { id: true, sequence: true, kind: true, title: true, normalizedContent: true, contentHash: true, validationStatus: true, fetchedAt: true, sourceEffectiveDate: true },
    });
    if (!v) throw new NotFoundException({ error: "VERSION_NOT_FOUND" });
    return { ...v, isCurrent: v.id === act.currentVersionId, fetchedAt: v.fetchedAt.toISOString() };
  }

  @Get(":key/articles/:articleKey")
  async article(@Param("key", new ZodPipe(Key)) key: string, @Param("articleKey", new ZodPipe(ArticleKey)) articleKey: string) {
    const act = await this.findAct(key);
    if (!act.currentVersionId) throw new NotFoundException({ error: "NO_CURRENT_VERSION" });
    const version = await this.db.legalActVersion.findUnique({ where: { id: act.currentVersionId }, select: { currentDerivationId: true } });
    if (!version?.currentDerivationId) throw new NotFoundException({ error: "ARTICLE_NOT_FOUND" });
    const av = await this.db.articleVersion.findFirst({
      where: { derivationId: version.currentDerivationId, article: { legalActId: act.id, articleKey } },
      select: { heading: true, content: true, paragraphs: true, contentHash: true, position: true, legalActVersion: { select: { sequence: true, kind: true } } },
    });
    if (!av) throw new NotFoundException({ error: "ARTICLE_NOT_FOUND" });
    return {
      act: this.summary(act),
      articleKey,
      heading: av.heading,
      content: av.content,
      paragraphs: av.paragraphs,
      contentHash: av.contentHash,
      version: av.legalActVersion,
    };
  }

  /**
   * A version laid out for reading: divisions, articles and other blocks in
   * document order. Article text is the stored ArticleVersion of the
   * version's current derivation, so the page shows exactly what is stored.
   */
  @Get(":key/document")
  async document(@Param("key", new ZodPipe(Key)) key: string, @Query(new ZodPipe(DocumentQuery)) q: z.infer<typeof DocumentQuery>) {
    const act = await this.findAct(key);
    const version = q.version
      ? await this.db.legalActVersion.findUnique({ where: { legalActId_sequence: { legalActId: act.id, sequence: q.version } } })
      : act.currentVersionId
        ? await this.db.legalActVersion.findUnique({ where: { id: act.currentVersionId } })
        : null;
    if (!version) throw new NotFoundException({ error: "VERSION_NOT_FOUND" });
    const [derivation, articles] = version.currentDerivationId
      ? await Promise.all([
          this.db.derivation.findUnique({ where: { id: version.currentDerivationId }, select: { parserVersion: true, checkedParserVersion: true } }),
          this.db.articleVersion.findMany({
            where: { derivationId: version.currentDerivationId },
            orderBy: { position: "asc" },
            select: { heading: true, content: true, paragraphs: true, article: { select: { articleKey: true } } },
          }),
        ])
      : [null, []];
    const stored = new Map(articles.map((a) => [a.article.articleKey, a]));
    const structure = parseStructure(version.originalContent, { extractArticles: ARTICLE_BEARING_TYPES.has(act.actType) });
    const blocks = structure.blocks.map((b): DocumentBlock => {
      const a = b.kind === "article" && b.articleKey ? stored.get(b.articleKey) : undefined;
      if (a && b.articleKey) return { kind: "article", articleKey: b.articleKey, heading: a.heading, text: a.content, paragraphs: a.paragraphs };
      return { kind: b.kind, text: normalizeDocumentText(b.text) };
    });
    const shown = new Set(blocks.flatMap((b) => ("articleKey" in b ? [b.articleKey] : [])));
    return {
      act: this.summary(act),
      version: {
        sequence: version.sequence,
        kind: version.kind,
        title: version.title,
        isCurrent: version.id === act.currentVersionId,
        validationStatus: version.validationStatus,
        fetchedAt: version.fetchedAt.toISOString(),
        supersededAt: version.supersededAt?.toISOString() ?? null,
        validFrom: day(version.validFrom),
        sourceEffectiveDate: version.sourceEffectiveDate,
        correctionReason: version.correctionReason,
        derivation,
      },
      toc: blocks.flatMap((b): TocEntry[] => {
        if (b.kind === "article" && "articleKey" in b) return [{ kind: "article", articleKey: b.articleKey, heading: b.heading }];
        if (b.kind === "division" || b.kind === "annex") return [{ kind: b.kind, text: b.text.split("\n")[0]!.slice(0, 200) }];
        return [];
      }),
      blocks,
      // Stored articles the layout could not place (only when the parser changed since the derivation).
      unplacedArticles: articles.filter((a) => !shown.has(a.article.articleKey)).map((a) => a.article.articleKey),
    };
  }

  /** Block-level comparison of two versions, with word-level detail inside changed blocks. */
  @Get(":key/compare")
  async compare(@Param("key", new ZodPipe(Key)) key: string, @Query(new ZodPipe(CompareQuery)) q: z.infer<typeof CompareQuery>) {
    const act = await this.findAct(key);
    const [a, b] = await Promise.all(
      [q.from, q.to].map((sequence) =>
        this.db.legalActVersion.findUnique({
          where: { legalActId_sequence: { legalActId: act.id, sequence } },
          select: { sequence: true, kind: true, normalizedContent: true, fetchedAt: true, validFrom: true },
        }),
      ),
    );
    if (!a || !b) throw new NotFoundException({ error: "VERSION_NOT_FOUND" });
    const { normalizedContent: textA, ...metaA } = a;
    const { normalizedContent: textB, ...metaB } = b;
    return {
      act: this.summary(act),
      from: { ...metaA, fetchedAt: metaA.fetchedAt.toISOString(), validFrom: day(metaA.validFrom) },
      to: { ...metaB, fetchedAt: metaB.fetchedAt.toISOString(), validFrom: day(metaB.validFrom) },
      ...compareTexts(textA, textB),
    };
  }

  /**
   * "Old version vs new version": what this act changes in a watched act
   * (Codul fiscal, its norms, Codul de procedură fiscală), read from its
   * amending instructions, with the replaced text where it can be found and
   * a word-level comparison. A reading of the texts, never applied to them.
   */
  @Get(":key/amendments")
  async amendments(@Param("key", new ZodPipe(Key)) key: string) {
    const act = await this.findAct(key);
    const view = await amendmentView(this.db, act.id);
    if (!view) throw new NotFoundException({ error: "ACT_NOT_FOUND" });
    return {
      act: view.act,
      targets: view.targets.map((t) => ({
        ...t,
        changes: t.changes.map((c) => {
          const oldText = c.oldText === null ? null : displayText(c.oldText);
          const newText = c.newText === null ? null : displayText(c.newText);
          return { ...c, oldText, newText, diff: compareProvision(oldText, newText) };
        }),
      })),
    };
  }

  /**
   * Relationship hints (parsed from titles: confidence < 1, never applied to
   * text) and other records of the same act: republications under the same
   * number, the code text vs its enacting law, identical current texts.
   */
  @Get(":key/related")
  async related(@Param("key", new ZodPipe(Key)) key: string) {
    const act = await this.findAct(key);
    const brief = { id: true, slug: true, title: true, actType: true, actNumber: true, actYear: true, validationStatus: true } as const;
    const outgoing = await this.db.legislativeRelationship.findMany({
      where: { fromActId: act.id },
      orderBy: [{ kind: "asc" }, { referenceText: "asc" }],
      select: { id: true, kind: true, referenceText: true, detectedBy: true, confidence: true, toAct: { select: brief } },
    });
    const outgoingOut = [];
    for (const r of outgoing) {
      let candidates: Array<Prisma.LegalActGetPayload<{ select: typeof brief }>> = [];
      if (!r.toAct) {
        const [ref] = parseActReferences(r.referenceText);
        if (ref) {
          const ids = (await actsForReference(this.db, ref)).filter((id) => id !== act.id).slice(0, 5);
          candidates = ids.length ? await this.db.legalAct.findMany({ where: { id: { in: ids } }, select: brief }) : [];
        }
      }
      outgoingOut.push({ ...r, candidates });
    }
    const incoming = await this.db.legislativeRelationship.findMany({
      where: { toActId: act.id },
      orderBy: { createdAt: "asc" },
      take: 200,
      select: { id: true, kind: true, referenceText: true, detectedBy: true, confidence: true, fromAct: { select: brief } },
    });

    const same = new Map<string, { act: Prisma.LegalActGetPayload<{ select: typeof brief }>; reasons: Set<string> }>();
    const add = (rows: Array<Prisma.LegalActGetPayload<{ select: typeof brief }>>, reason: string) => {
      for (const a of rows) {
        if (a.id === act.id) continue;
        const e = same.get(a.id) ?? { act: a, reasons: new Set<string>() };
        e.reasons.add(reason);
        same.set(a.id, e);
      }
    };
    if (act.actNumber && act.actYear) {
      add(await this.db.legalAct.findMany({ where: { actType: act.actType, actNumber: act.actNumber, actYear: act.actYear }, select: brief }), "same_number");
    }
    if (act.actType === "COD") {
      // "CODUL MUNCII ... ( Legea nr. 53/2003 )": the law that enacted the code.
      for (const ref of parseActReferences(act.title)) {
        const ids = await actsForReference(this.db, ref);
        if (ids.length) add(await this.db.legalAct.findMany({ where: { id: { in: ids } }, select: brief }), "enacting_law");
      }
    } else if (act.actNumber && act.actYear && (act.actType === "LEGE" || act.actType === "ORDONANTA_URGENTA" || act.actType === "ORDONANTA")) {
      const codes = await this.db.legalAct.findMany({
        where: { actType: "COD", actYear: act.actYear, title: { contains: `nr. ${act.actNumber}` } },
        select: brief,
      });
      add(
        codes.filter((c) => parseActReferences(c.title).some((r) => r.actType === act.actType && r.number === act.actNumber && r.year === act.actYear)),
        "code_record",
      );
    }
    if (act.currentVersionId) {
      const v = await this.db.legalActVersion.findUnique({ where: { id: act.currentVersionId }, select: { contentHash: true } });
      if (v) {
        const twins = await this.db.legalAct.findMany({ where: { currentVersion: { contentHash: v.contentHash } }, select: brief, take: 20 });
        add(twins, "identical_text");
      }
    }

    return {
      act: this.summary(act),
      outgoing: outgoingOut,
      incoming,
      sameAct: [...same.values()].map((e) => ({ ...e.act, reasons: [...e.reasons].sort() })),
    };
  }

  private async findAct(key: string) {
    const act = await this.db.legalAct.findFirst({
      where: UUID_RE.test(key) ? { id: key } : { slug: key },
      select: { ...actSummarySelect, currentVersionId: true, publicationId: true },
    });
    if (!act) throw new NotFoundException({ error: "ACT_NOT_FOUND" });
    return act;
  }

  private summary(a: Prisma.LegalActGetPayload<{ select: typeof actSummarySelect }>) {
    return {
      id: a.id,
      slug: a.slug,
      actType: a.actType,
      rawActType: a.rawActType,
      actNumber: a.actNumber,
      actYear: a.actYear,
      actDate: day(a.actDate),
      title: a.title,
      issuingAuthority: a.issuingAuthority,
      publicationDate: day(a.publicationDate),
      entryIntoForceDate: day(a.entryIntoForceDate),
      entryIntoForceDateSource: a.entryIntoForceDateSource,
      status: a.status,
      validationStatus: a.validationStatus,
      requiresWarning: UNVERIFIED.includes(a.validationStatus),
      isIndexable: a.isIndexable,
      sourceUrl: a.sourceUrl,
      lastFetchedAt: a.lastFetchedAt?.toISOString() ?? null,
      lastVerifiedAt: a.lastVerifiedAt?.toISOString() ?? null,
    };
  }
}

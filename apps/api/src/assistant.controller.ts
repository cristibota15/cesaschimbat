import { Feature } from "./features.js";
import {
  buildUserPrompt,
  checkGrounding,
  newNonce,
  normalizeQuestion,
  planForUser,
  searchIndexNames,
  startOfUtcDay,
  toSources,
  type ArticleDocument,
  type PublicUser,
  type RetrievedArticle,
} from "@lege/core";
import type { Db, Prisma } from "@lege/db";
import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpException,
  Inject,
  Logger,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from "@nestjs/common";
import { Throttle } from "@nestjs/throttler";
import type { Meilisearch } from "meilisearch";
import { z } from "zod";
import { ANSWER_MODEL, ModelUnavailableError, type AnswerModel } from "./assistant.js";
import { DB, SEARCH } from "./infra.module.js";
import { API_CONFIG, type ApiConfig } from "./config.js";
import { CurrentUser, SessionGuard } from "./session.js";
import { ZodPipe } from "./zod.js";

const AskBody = z
  .object({
    question: z.string().max(2000).transform(normalizeQuestion).pipe(z.string().min(5).max(1000)),
    actId: z.uuid().optional(),
  })
  .strict();

/** Search hits fetched; the best MAX_SOURCES that are still current are sent. */
const RETRIEVE_HITS = 12;

/**
 * Questions answered only from stored article texts (DATA_INTEGRITY.md R14).
 * An answer whose citations do not check out against the texts sent is
 * withheld, and the attempt is kept for review.
 */
@Feature("assistant")
@UseGuards(SessionGuard)
@Controller("v1/assistant")
export class AssistantController {
  private readonly log = new Logger(AssistantController.name);
  private readonly indexes: { acts: string; articles: string };

  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(SEARCH) private readonly search: Meilisearch | null,
    @Inject(ANSWER_MODEL) private readonly model: AnswerModel | null,
    @Inject(API_CONFIG) config: ApiConfig,
  ) {
    this.indexes = searchIndexNames(config.MEILI_INDEX_PREFIX);
  }

  @Post("ask")
  @HttpCode(200)
  // Each call can run for a while and costs money: a tighter per-IP limit than the API default.
  @Throttle({ default: { ttl: 60_000, limit: 10 } })
  async ask(@CurrentUser() user: PublicUser, @Body(new ZodPipe(AskBody)) body: z.infer<typeof AskBody>) {
    if (!this.model || !this.search) throw new ServiceUnavailableException({ error: "ASSISTANT_DISABLED", message: "Asistentul nu este configurat." });
    const now = new Date();
    const plan = await planForUser(this.db, user.id, now);
    const limit = plan.limits.assistantQuestionsPerDay;

    // Reserve the question against the quota first; concurrent requests of one user are serialized.
    const conversationId = await this.db.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`assistant:${user.id}`}))`;
      const used = await tx.aIConversation.count({ where: { userId: user.id, createdAt: { gte: startOfUtcDay(now) } } });
      if (used >= limit) return null;
      const row = await tx.aIConversation.create({
        data: { userId: user.id, title: body.question.slice(0, 200), messages: [{ role: "user", content: body.question, createdAt: now.toISOString() }] },
        select: { id: true },
      });
      return row.id;
    });
    if (!conversationId) {
      throw new HttpException({ error: "QUOTA_EXCEEDED", message: "Ați atins limita zilnică de întrebări pentru planul dvs.", limit, plan: plan.code }, 429);
    }

    try {
      const sources = toSources(await this.retrieve(body.question, body.actId));
      const prompt = buildUserPrompt(body.question, sources, newNonce());
      const result = await this.model.answer(prompt);
      const grounding = result.answer ? checkGrounding(result.answer, sources) : null;

      const sent = sources.map((s) => ({ id: s.id, articleVersionId: s.articleVersionId, truncated: s.truncated }));
      const accepted = grounding?.ok === true;
      const reply = accepted
        ? { status: grounding.status, answer: grounding.answer, citations: grounding.citations }
        : {
            status: "withheld" as const,
            answer: "Nu am putut verifica un răspuns pe baza textelor din baza noastră. Încercați să reformulați întrebarea sau căutați direct actul.",
            citations: [],
          };
      const assistantMessage = {
        role: "assistant",
        ...reply,
        model: result.model,
        stopReason: result.stopReason,
        sources: sent,
        ...(accepted ? {} : { rejected: result.answer, problems: grounding && !grounding.ok ? grounding.problems : [{ kind: "no_parsed_output" }] }),
        usage: result.usage,
        createdAt: new Date().toISOString(),
      };
      const prev = await this.db.aIConversation.findUniqueOrThrow({ where: { id: conversationId }, select: { messages: true } });
      await this.db.aIConversation.update({
        where: { id: conversationId },
        data: {
          messages: [...(prev.messages as Prisma.JsonArray), assistantMessage] as Prisma.InputJsonValue,
          promptTokens: result.usage.inputTokens + result.usage.cacheReadTokens + result.usage.cacheWriteTokens,
          completionTokens: result.usage.outputTokens,
        },
      });
      if (!accepted) this.log.warn({ conversationId, problems: assistantMessage.problems }, "assistant answer withheld");

      const used = await this.db.aIConversation.count({ where: { userId: user.id, createdAt: { gte: startOfUtcDay(now) } } });
      return {
        id: conversationId,
        ...reply,
        disclaimer: "Informație juridică generală, nu consultanță juridică. Verificați textul citat în actul integral.",
        quota: { limit, used, remaining: Math.max(0, limit - used) },
      };
    } catch (err) {
      // A failed call does not count against the quota.
      await this.db.aIConversation.delete({ where: { id: conversationId } }).catch(() => undefined);
      if (err instanceof ModelUnavailableError) {
        this.log.error({ err: err.message }, "assistant model unavailable");
        throw new ServiceUnavailableException({ error: "ASSISTANT_UNAVAILABLE", message: "Asistentul nu este disponibil momentan." });
      }
      if (err instanceof HttpException) throw err;
      throw err;
    }
  }

  /** The user's recent questions with their stored answers. */
  @Get("history")
  async history(@CurrentUser() user: PublicUser) {
    const rows = await this.db.aIConversation.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
      take: 30,
      select: { id: true, title: true, messages: true, createdAt: true },
    });
    return {
      items: rows.map((r) => {
        const msgs = (r.messages ?? []) as Array<Record<string, unknown>>;
        const a = msgs.find((m) => m["role"] === "assistant");
        return {
          id: r.id,
          question: r.title,
          status: a?.["status"] ?? "pending",
          answer: a?.["answer"] ?? null,
          citations: a?.["citations"] ?? [],
          createdAt: r.createdAt.toISOString(),
        };
      }),
    };
  }

  /**
   * Article search, then the full stored text from Postgres. Hits whose article
   * version is no longer the act's current text (stale index) are skipped.
   */
  private async retrieve(question: string, actId: string | undefined): Promise<RetrievedArticle[]> {
    let hits: ArticleDocument[];
    const search = this.search;
    if (!search) return [];
    try {
      const filter = [`validationStatus != FAILED_VALIDATION`, ...(actId ? [`actId = "${actId}"`] : [])];
      const r = await search.index(this.indexes.articles).search<ArticleDocument>(question, {
        filter,
        limit: RETRIEVE_HITS,
        attributesToRetrieve: ["articleVersionId"],
      });
      hits = r.hits;
    } catch (err) {
      this.log.error({ err: err instanceof Error ? err.message : String(err) }, "assistant retrieval failed");
      throw new ServiceUnavailableException({ error: "SEARCH_UNAVAILABLE" });
    }
    const ids = hits.map((h) => h.articleVersionId);
    if (!ids.length) return [];
    const rows = await this.db.articleVersion.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        heading: true,
        content: true,
        derivationId: true,
        legalActVersionId: true,
        article: { select: { articleKey: true } },
        legalActVersion: {
          select: { currentDerivationId: true, legalAct: { select: { id: true, slug: true, title: true, currentVersionId: true, validationStatus: true } } },
        },
      },
    });
    const byId = new Map(rows.map((r) => [r.id, r]));
    const out: RetrievedArticle[] = [];
    for (const id of ids) {
      const r = byId.get(id);
      if (!r) continue;
      const act = r.legalActVersion.legalAct;
      const current = act.currentVersionId === r.legalActVersionId && r.legalActVersion.currentDerivationId === r.derivationId;
      if (!current) continue;
      out.push({
        articleVersionId: r.id,
        actId: act.id,
        actSlug: act.slug,
        actTitle: act.title,
        articleKey: r.article.articleKey,
        heading: r.heading,
        content: r.content,
        validationStatus: act.validationStatus,
      });
    }
    return out;
  }
}

import { timingSafeEqual } from "node:crypto";
import {
  countOutdatedDerivations,
  createImportJob,
  createReprocessJob,
  DERIVATION_VERSION,
  JUST_RO_SOURCE_CODE,
  JustRoSoapProvider,
} from "@lege/core";
import type { Db, ImportJobStatus, Prisma, ReviewTaskStatus, UserRole } from "@lege/db";
import {
  Body,
  type CanActivate,
  Controller,
  type ExecutionContext,
  ForbiddenException,
  Get,
  HttpCode,
  Inject,
  Injectable,
  NotFoundException,
  Param,
  Post,
  Query,
  ServiceUnavailableException,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import type { Queue } from "bullmq";
import type { Request } from "express";
import { z } from "zod";
import { API_CONFIG, type ApiConfig } from "./config.js";
import { DB, INGEST_QUEUE, MAINTENANCE_QUEUE } from "./infra.module.js";
import { hasRole, requireCsrfHeader, sessionUser } from "./session.js";
import { ZodPipe } from "./zod.js";

/** Roles that may use a controller besides the admin token (default: ADMIN). */
export const AdminRoles = Reflector.createDecorator<UserRole[]>();

/**
 * Admin access: either the bearer token (operators, scripts; compared in
 * constant time) or a signed-in user with an allowed role. With neither an
 * admin token configured nor a session, the admin API is unavailable.
 */
@Injectable()
export class AdminTokenGuard implements CanActivate {
  constructor(
    @Inject(API_CONFIG) private readonly config: ApiConfig,
    @Inject(DB) private readonly db: Db,
    @Inject(Reflector) private readonly reflector: Reflector,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest<Request>();
    const header = req.headers.authorization ?? "";
    if (header.startsWith("Bearer ")) {
      const expected = this.config.ADMIN_API_TOKEN;
      if (!expected) throw new ServiceUnavailableException({ error: "ADMIN_API_DISABLED" });
      const a = Buffer.from(header.slice(7));
      const b = Buffer.from(expected);
      if (a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException({ error: "UNAUTHORIZED" });
      return true;
    }
    const user = await sessionUser(this.db, req);
    if (!user) {
      if (!this.config.ADMIN_API_TOKEN) throw new ServiceUnavailableException({ error: "ADMIN_API_DISABLED" });
      throw new UnauthorizedException({ error: "UNAUTHORIZED" });
    }
    const roles = this.reflector.getAllAndOverride(AdminRoles, [ctx.getHandler(), ctx.getClass()]) ?? ["ADMIN"];
    if (!hasRole(user, roles)) throw new ForbiddenException({ error: "FORBIDDEN" });
    requireCsrfHeader(req);
    return true;
  }
}

const SyncBody = z
  .object({
    query: z
      .object({
        title: z.string().trim().min(2).max(200).optional(),
        text: z.string().trim().min(2).max(200).optional(),
        year: z.number().int().min(1800).max(2100).optional(),
        number: z.number().int().min(1).max(100_000).optional(),
      })
      .strict()
      .refine((q) => Object.values(q).some((v) => v !== undefined), "At least one search field is required"),
    maxPages: z.number().int().min(1).max(50).default(1),
  })
  .strict();

const ReprocessBody = z
  .object({
    // Acts by id; omitted means every act with an outdated derivation.
    actIds: z.array(z.uuid()).min(1).max(1000).optional(),
    limit: z.number().int().min(1).max(10_000).default(500),
    dryRun: z.boolean().default(false),
  })
  .strict();

const JOB_STATUSES = ["QUEUED", "RUNNING", "SUCCEEDED", "PARTIAL", "FAILED", "CANCELLED"] as const satisfies readonly ImportJobStatus[];
const TASK_STATUSES = ["OPEN", "IN_PROGRESS", "RESOLVED", "DISMISSED"] as const satisfies readonly ReviewTaskStatus[];

const ListJobs = z.object({
  status: z.enum(JOB_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
const ListTasks = z.object({
  status: z.enum(TASK_STATUSES).default("OPEN"),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
const Uuid = z.uuid();

const INGEST_JOB_OPTIONS = {
  attempts: 4,
  backoff: { type: "exponential" as const, delay: 60_000 },
  removeOnComplete: { age: 7 * 24 * 3600, count: 1000 },
  removeOnFail: false,
};

@UseGuards(AdminTokenGuard)
@Controller("v1/admin")
export class AdminController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(INGEST_QUEUE) private readonly ingestQueue: Queue | null,
    @Inject(MAINTENANCE_QUEUE) private readonly maintenanceQueue: Queue | null,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  @Get("overview")
  async overview() {
    const [acts, versions, articleVersions, byStatus, openTasks, failedJobs, lastSuccess, sources, rawFailed] = await Promise.all([
      this.db.legalAct.count(),
      this.db.legalActVersion.count(),
      this.db.articleVersion.count(),
      this.db.legalAct.groupBy({ by: ["validationStatus"], _count: { _all: true } }),
      this.db.reviewTask.count({ where: { status: { in: ["OPEN", "IN_PROGRESS"] } } }),
      this.db.importJob.count({ where: { status: "FAILED" } }),
      this.db.importJob.findFirst({ where: { status: { in: ["SUCCEEDED", "PARTIAL"] } }, orderBy: { finishedAt: "desc" }, select: { id: true, finishedAt: true, status: true } }),
      this.db.legislativeSource.findMany({ select: { code: true, name: true, authoritative: true, availability: true, availabilityDetail: true, availabilityCheckedAt: true, reuseTermsConfirmedAt: true } }),
      this.db.rawSourceDocument.count({ where: { parseStatus: "FAILED" } }),
    ]);
    const queueCounts = this.ingestQueue ? await this.ingestQueue.getJobCounts("waiting", "active", "delayed", "failed", "completed") : null;
    const sourceIds = await this.db.legislativeSource.findMany({ select: { id: true } });
    const outdated = await Promise.all(sourceIds.map((s) => countOutdatedDerivations(this.db, s.id)));
    return {
      totals: { acts, versions, articleVersions, rawDocumentsFailed: rawFailed },
      derivations: { parserVersion: DERIVATION_VERSION, outdatedVersions: outdated.reduce((a, b) => a + b, 0) },
      actsByValidationStatus: Object.fromEntries(byStatus.map((s) => [s.validationStatus, s._count._all])),
      openReviewTasks: openTasks,
      failedImportJobs: failedJobs,
      lastSuccessfulImport: lastSuccess,
      sources,
      queue: queueCounts,
    };
  }

  @Get("import-jobs")
  importJobs(@Query(new ZodPipe(ListJobs)) q: z.infer<typeof ListJobs>) {
    return this.db.importJob.findMany({
      where: q.status ? { status: q.status } : {},
      orderBy: { createdAt: "desc" },
      take: q.limit,
      include: { source: { select: { code: true } } },
    });
  }

  @Get("import-jobs/:id/logs")
  async importJobLogs(@Param("id", new ZodPipe(Uuid)) id: string) {
    const job = await this.db.importJob.findUnique({ where: { id } });
    if (!job) throw new NotFoundException({ error: "IMPORT_JOB_NOT_FOUND" });
    const logs = await this.db.syncLog.findMany({ where: { importJobId: id }, orderBy: { createdAt: "asc" }, take: 1000 });
    return { job, logs };
  }

  @Get("review-tasks")
  reviewTasks(@Query(new ZodPipe(ListTasks)) q: z.infer<typeof ListTasks>) {
    return this.db.reviewTask.findMany({
      where: { status: q.status },
      orderBy: { createdAt: "asc" },
      take: q.limit,
      include: { legalAct: { select: { id: true, slug: true, title: true, sourceUrl: true } } },
    });
  }

  /** Queue a targeted import from the official source. Audited. */
  @Post("sync")
  @HttpCode(202)
  async sync(@Body(new ZodPipe(SyncBody)) body: z.infer<typeof SyncBody>) {
    const queue = this.queue();
    const maxPages = Math.min(body.maxPages, this.config.JUST_RO_MAX_PAGES_PER_JOB);
    // Provider instance used only to register the source row; it makes no request.
    const provider = new JustRoSoapProvider({ userAgent: "registration-only" });
    const importJobId = await createImportJob(this.db, provider, {
      kind: "MANUAL",
      params: { query: body.query, maxPages } as Prisma.InputJsonValue,
      triggeredBy: "admin-api",
    });
    const job = await queue.add(
      "search-import",
      { importJobId, providerCode: JUST_RO_SOURCE_CODE, query: body.query, maxPages },
      { ...INGEST_JOB_OPTIONS, jobId: importJobId },
    );
    await this.audit("sync.queued", "ImportJob", importJobId, { query: body.query, maxPages, queueJobId: job.id });
    return { importJobId, queueJobId: job.id, maxPages };
  }

  /** Re-queue a failed or partial import with the same parameters (resumes from its checkpoint). */
  @Post("import-jobs/:id/retry")
  @HttpCode(202)
  async retry(@Param("id", new ZodPipe(Uuid)) id: string) {
    const original = await this.db.importJob.findUnique({ where: { id }, include: { source: true } });
    if (!original) throw new NotFoundException({ error: "IMPORT_JOB_NOT_FOUND" });
    if (original.source.code !== JUST_RO_SOURCE_CODE) throw new NotFoundException({ error: "SOURCE_NOT_RETRYABLE" });
    const params = original.params as { query?: unknown; maxPages?: number };
    const parsed = SyncBody.safeParse({ query: params.query, maxPages: params.maxPages ?? 1 });
    if (!parsed.success) throw new NotFoundException({ error: "IMPORT_JOB_PARAMS_INVALID" });
    const job = await this.queue().add(
      "search-import",
      // A fresh queue job starts with attemptsMade 0, so ask for the resume explicitly.
      { importJobId: id, providerCode: JUST_RO_SOURCE_CODE, query: parsed.data.query, maxPages: parsed.data.maxPages, resume: true },
      { ...INGEST_JOB_OPTIONS, jobId: `${id}:retry:${Date.now()}` },
    );
    await this.db.importJob.update({ where: { id }, data: { status: "QUEUED" } });
    await this.audit("import_job.retried", "ImportJob", id, { queueJobId: job.id });
    return { importJobId: id, queueJobId: job.id };
  }

  /**
   * Queue a rebuild of derived data (articles, metadata, issues) from stored raw
   * records with the current parser. One job per source. Never contacts a source. Audited.
   */
  @Post("reprocess")
  @HttpCode(202)
  async reprocess(@Body(new ZodPipe(ReprocessBody)) body: z.infer<typeof ReprocessBody>) {
    const maintenance = this.maintenanceQueueOrFail();
    let sourceIds: string[];
    if (body.actIds) {
      const acts = await this.db.legalAct.findMany({ where: { id: { in: body.actIds } }, select: { id: true, sourceId: true } });
      if (acts.length !== new Set(body.actIds).size) throw new NotFoundException({ error: "ACT_NOT_FOUND" });
      sourceIds = [...new Set(acts.map((a) => a.sourceId))];
    } else {
      sourceIds = (await this.db.legislativeSource.findMany({ select: { id: true } })).map((s) => s.id);
    }
    const jobs: Array<{ importJobId: string; sourceId: string; outdatedVersions: number }> = [];
    for (const sourceId of sourceIds) {
      const outdatedVersions = await countOutdatedDerivations(this.db, sourceId);
      if (!outdatedVersions) continue;
      const params = { ...(body.actIds ? { legalActIds: body.actIds } : {}), limit: body.limit, dryRun: body.dryRun };
      const importJobId = await createReprocessJob(this.db, { sourceId, params, triggeredBy: "admin-api" });
      await maintenance.add("reprocess", { importJobId, sourceId, ...params }, { jobId: importJobId, attempts: 1, removeOnFail: false });
      await this.audit("reprocess.queued", "ImportJob", importJobId, { sourceId, ...params });
      jobs.push({ importJobId, sourceId, outdatedVersions });
    }
    return { parserVersion: DERIVATION_VERSION, jobs };
  }

  /** Queues live in Redis; without it (Vercel) queued work is refused instead of lost. */
  private queue(): Queue {
    if (!this.ingestQueue) throw new ServiceUnavailableException({ error: "QUEUES_DISABLED", message: "This deployment has no worker queues (REDIS_URL is empty)." });
    return this.ingestQueue;
  }

  private maintenanceQueueOrFail(): Queue {
    if (!this.maintenanceQueue) throw new ServiceUnavailableException({ error: "QUEUES_DISABLED", message: "This deployment has no worker queues (REDIS_URL is empty)." });
    return this.maintenanceQueue;
  }

  private async audit(action: string, targetType: string, targetId: string, details: Record<string, unknown>) {
    await this.db.auditLog.create({
      data: { actorLabel: "admin-token", action, targetType, targetId, details: details as Prisma.InputJsonValue },
    });
  }
}

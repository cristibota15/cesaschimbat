import { acceptVersion, closeReviewTask, createManualCorrection, ReviewError, type Actor } from "@lege/core";
import type { Db } from "@lege/db";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  HttpCode,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  UnprocessableEntityException,
  UseGuards,
} from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { AdminRoles, AdminTokenGuard } from "./admin.controller.js";
import { DB } from "./infra.module.js";
import { sessionUser } from "./session.js";
import { ZodPipe } from "./zod.js";

const Uuid = z.uuid();
const Sequence = z.coerce.number().int().min(1);
// Until user accounts exist, every review action names the person who took it.
const Reviewer = z.string().trim().min(2).max(100).optional();
const Note = z.string().trim().min(3).max(2000);

const CloseBody = z.object({ note: Note, reviewer: Reviewer }).strict();
const AcceptBody = z.object({ note: Note, reviewer: Reviewer, reviewTaskId: z.uuid().optional() }).strict();
const CorrectionBody = z
  .object({
    edits: z
      .array(z.object({ find: z.string().min(1).max(20_000), replace: z.string().max(20_000) }).strict())
      .min(1)
      .max(50),
    reason: z.string().trim().min(10).max(2000),
    reviewer: Reviewer,
    reviewTaskId: z.uuid().optional(),
  })
  .strict();

/**
 * The signed-in user acts as themselves. With the admin token, the request
 * must name the person, since a shared token identifies nobody.
 */
async function actorFor(db: Db, req: Request, reviewer: string | undefined): Promise<Actor> {
  const user = (req.headers.authorization ?? "").startsWith("Bearer ") ? null : await sessionUser(db, req);
  if (user) return { label: `user:${user.email}`, userId: user.id };
  if (!reviewer) throw new BadRequestException({ error: "VALIDATION_FAILED", issues: [{ path: "reviewer", message: "Required with the admin token" }] });
  return { label: `admin-token:${reviewer}` };
}

/** Payload keys of review tasks that point at versions. */
const VERSION_KEYS = ["versionId", "newVersionId", "previousVersionId", "currentVersionId", "matchedVersionId", "supersededCorrectionId"];

/** Review workflow (DATA_INTEGRITY.md R3, R10, R11). Every write is audited. */
@UseGuards(AdminTokenGuard)
@AdminRoles(["ADMIN", "EDITOR"])
@Controller("v1/admin")
export class ReviewController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** A task with the evidence a reviewer needs: the act and every version it refers to. */
  @Get("review-tasks/:id")
  async task(@Param("id", new ZodPipe(Uuid)) id: string) {
    const task = await this.db.reviewTask.findUnique({ where: { id } });
    if (!task) throw new NotFoundException({ error: "REVIEW_TASK_NOT_FOUND" });
    const act = task.legalActId
      ? await this.db.legalAct.findUnique({
          where: { id: task.legalActId },
          select: { id: true, slug: true, title: true, sourceUrl: true, validationStatus: true, isIndexable: true, currentVersionId: true },
        })
      : null;
    const payload = (task.payload ?? {}) as Record<string, unknown>;
    const versionIds = [...new Set(VERSION_KEYS.map((k) => payload[k]).filter((v): v is string => typeof v === "string" && Uuid.safeParse(v).success))];
    const versions = await this.db.legalActVersion.findMany({
      where: { id: { in: versionIds } },
      orderBy: { sequence: "asc" },
      select: {
        id: true,
        sequence: true,
        kind: true,
        validationStatus: true,
        contentHash: true,
        normalizedContent: true,
        fetchedAt: true,
        supersededAt: true,
        currentDerivationId: true,
        correctionReason: true,
        createdByLabel: true,
      },
    });
    const evidence = [];
    for (const v of versions) {
      const [articles, issues] = v.currentDerivationId
        ? await Promise.all([
            this.db.articleVersion.count({ where: { derivationId: v.currentDerivationId } }),
            this.db.validationError.findMany({
              where: { derivationId: v.currentDerivationId, resolvedAt: null, severity: { not: "INFO" } },
              select: { ruleCode: true, severity: true, message: true },
            }),
          ])
        : [0, []];
      const { normalizedContent, currentDerivationId: _d, ...rest } = v;
      evidence.push({
        ...rest,
        isCurrent: act?.currentVersionId === v.id,
        textLength: normalizedContent.length,
        articles,
        issues,
        fetchedAt: v.fetchedAt.toISOString(),
        supersededAt: v.supersededAt?.toISOString() ?? null,
      });
    }
    return { task, act, versions: evidence };
  }

  @Post("review-tasks/:id/resolve")
  @HttpCode(200)
  async resolve(@Req() req: Request, @Param("id", new ZodPipe(Uuid)) id: string, @Body(new ZodPipe(CloseBody)) body: z.infer<typeof CloseBody>) {
    const actor = await actorFor(this.db, req, body.reviewer);
    return run(() => closeReviewTask({ db: this.db, taskId: id, outcome: "RESOLVED", note: body.note, actor }));
  }

  @Post("review-tasks/:id/dismiss")
  @HttpCode(200)
  async dismiss(@Req() req: Request, @Param("id", new ZodPipe(Uuid)) id: string, @Body(new ZodPipe(CloseBody)) body: z.infer<typeof CloseBody>) {
    const actor = await actorFor(this.db, req, body.reviewer);
    return run(() => closeReviewTask({ db: this.db, taskId: id, outcome: "DISMISSED", note: body.note, actor }));
  }

  /** The exact stored text of a version: corrections are edits against this. */
  @Get("acts/:id/versions/:sequence/source-text")
  async sourceText(@Param("id", new ZodPipe(Uuid)) id: string, @Param("sequence", new ZodPipe(Sequence)) sequence: number) {
    const v = await this.db.legalActVersion.findUnique({
      where: { legalActId_sequence: { legalActId: id, sequence } },
      select: { id: true, sequence: true, kind: true, originalContent: true, originalContentHash: true, contentHash: true },
    });
    if (!v) throw new NotFoundException({ error: "VERSION_NOT_FOUND" });
    return v;
  }

  @Post("acts/:id/versions/:sequence/accept")
  @HttpCode(200)
  async accept(
    @Req() req: Request,
    @Param("id", new ZodPipe(Uuid)) id: string,
    @Param("sequence", new ZodPipe(Sequence)) sequence: number,
    @Body(new ZodPipe(AcceptBody)) body: z.infer<typeof AcceptBody>,
  ) {
    const actor = await actorFor(this.db, req, body.reviewer);
    return run(() =>
      acceptVersion({
        db: this.db,
        legalActId: id,
        sequence,
        note: body.note,
        actor,
        ...(body.reviewTaskId ? { reviewTaskId: body.reviewTaskId } : {}),
      }),
    );
  }

  /** R3: correct the current text with exact edits; creates a MANUAL_CORRECTION version. */
  @Post("acts/:id/corrections")
  @HttpCode(201)
  async correct(@Req() req: Request, @Param("id", new ZodPipe(Uuid)) id: string, @Body(new ZodPipe(CorrectionBody)) body: z.infer<typeof CorrectionBody>) {
    const actor = await actorFor(this.db, req, body.reviewer);
    return run(() =>
      createManualCorrection({
        db: this.db,
        legalActId: id,
        edits: body.edits,
        reason: body.reason,
        actor,
        ...(body.reviewTaskId ? { reviewTaskId: body.reviewTaskId } : {}),
      }),
    );
  }
}

async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ReviewError) {
      const body = { error: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) };
      if (err.kind === "not_found") throw new NotFoundException(body);
      if (err.kind === "conflict") throw new ConflictException(body);
      throw new UnprocessableEntityException(body);
    }
    throw err;
  }
}

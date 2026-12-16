import { gazettePart, resolveWatchedRecords, watchedActsInScope, MO_SOURCE_CODE } from "@lege/core";
import type { Db, Prisma, WatchMatchKind } from "@lege/db";
import { Controller, Get, Inject, NotFoundException, Param, Query } from "@nestjs/common";
import { z } from "zod";
import { DB } from "./infra.module.js";
import { ZodPipe } from "./zod.js";

const KINDS = ["AMENDS", "REPEALS", "IMPLEMENTS", "INTERPRETS", "CORRECTS", "REPUBLISHES", "MENTIONS"] as const satisfies readonly WatchMatchKind[];

const FeedQuery = z.object({
  /** One watched act ("codul-fiscal"); default: every act in the scope. */
  watch: z.string().trim().regex(/^[a-z0-9-]{1,60}$/).optional(),
  /** Comma-separated kinds; default: everything except MENTIONS. */
  kinds: z
    .string()
    .trim()
    .transform((v) => v.split(",").map((k) => k.trim().toUpperCase()))
    .pipe(z.array(z.enum(KINDS)).min(1))
    .optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  noticeDays: z.coerce.number().int().min(1).max(60).default(14),
});

const day = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/**
 * Watched acts (core/src/watch): what changed, implemented or interpreted them,
 * as stored acts from legislatie.just.ro, and what Monitorul Oficial listed
 * today whose text has not arrived yet. Relations are parser hints: each item
 * carries its confidence and the passage it was read from.
 */
@Controller("v1/watch")
export class WatchController {
  constructor(@Inject(DB) private readonly db: Db) {}

  @Get(":scope")
  async feed(@Param("scope") scope: string, @Query(new ZodPipe(FeedQuery)) q: z.infer<typeof FeedQuery>) {
    const specs = watchedActsInScope(scope);
    if (!specs.length) throw new NotFoundException({ error: "UNKNOWN_SCOPE" });
    const selected = q.watch ? specs.filter((s) => s.key === q.watch) : specs;
    if (!selected.length) throw new NotFoundException({ error: "UNKNOWN_WATCHED_ACT" });
    const keys = selected.map((s) => s.key);
    const kinds = q.kinds ?? KINDS.filter((k) => k !== "MENTIONS");

    const acts = [];
    for (const spec of selected) {
      const records = await resolveWatchedRecords(this.db, spec);
      acts.push({
        key: spec.key,
        commonName: spec.commonName,
        citation: spec.citation,
        records: records.map((r) => ({
          id: r.id,
          slug: r.slug,
          title: r.title,
          actType: r.actType,
          validationStatus: r.validationStatus,
          lastVerifiedAt: r.lastVerifiedAt?.toISOString() ?? null,
          currentVersion: r.currentVersion,
        })),
      });
    }

    const matches = await this.db.watchMatch.findMany({
      where: { watchKey: { in: keys }, kind: { in: [...kinds] } },
      orderBy: [{ legalAct: { publicationDate: { sort: "desc", nulls: "last" } } }, { createdAt: "desc" }, { id: "asc" }],
      take: q.limit,
      select: {
        watchKey: true,
        kind: true,
        confidence: true,
        foundIn: true,
        evidence: true,
        createdAt: true,
        legalAct: {
          select: {
            id: true,
            slug: true,
            title: true,
            actType: true,
            actNumber: true,
            actYear: true,
            validationStatus: true,
            entryIntoForceDate: true,
            publication: { select: { name: true, part: true, number: true, publicationDate: true } },
          },
        },
      },
    });

    const since = new Date(Date.now() - q.noticeDays * 86_400_000);
    const notices = await this.db.monitorulOficialNotice.findMany({
      where: { issueDate: { gte: since }, watchKeys: { hasSome: keys } },
      orderBy: [{ issueDate: "desc" }, { firstSeenAt: "desc" }],
      take: 100,
      include: { legalAct: { select: { slug: true, title: true } } },
    });

    const [lastWatchRun, moSource] = await Promise.all([
      this.db.importJob.findFirst({
        where: { params: { path: ["watch"], equals: scope } as Prisma.JsonFilter<"ImportJob">, status: { in: ["SUCCEEDED", "PARTIAL"] } },
        orderBy: { finishedAt: "desc" },
        select: { finishedAt: true },
      }),
      this.db.legislativeSource.findUnique({ where: { code: MO_SOURCE_CODE }, select: { availability: true, availabilityCheckedAt: true } }),
    ]);

    return {
      scope,
      acts,
      updates: matches.map((m) => {
        const pub = m.legalAct.publication;
        return {
          watchKey: m.watchKey,
          kind: m.kind,
          confidence: m.confidence,
          foundIn: m.foundIn,
          evidence: m.evidence,
          detectedAt: m.createdAt.toISOString(),
          act: {
            id: m.legalAct.id,
            slug: m.legalAct.slug,
            title: m.legalAct.title,
            actType: m.legalAct.actType,
            actNumber: m.legalAct.actNumber,
            actYear: m.legalAct.actYear,
            validationStatus: m.legalAct.validationStatus,
            entryIntoForceDate: day(m.legalAct.entryIntoForceDate),
            publication: pub ? { name: pub.name, number: pub.number, date: day(pub.publicationDate), part: gazettePart(pub) } : null,
          },
        };
      }),
      notices: notices.map((n) => ({
        id: n.id,
        issue: { number: n.issueNumber, date: day(n.issueDate), part: n.part },
        issuer: n.issuer,
        title: n.title,
        actNumber: n.actNumber,
        actDate: day(n.actDate),
        watchKeys: n.watchKeys.filter((k) => keys.includes(k)),
        kind: n.watchKind,
        firstSeenAt: n.firstSeenAt.toISOString(),
        issueUrl: n.issueUrl,
        act: n.legalAct ? { slug: n.legalAct.slug, title: n.legalAct.title } : null,
      })),
      status: {
        lastWatchRunAt: lastWatchRun?.finishedAt?.toISOString() ?? null,
        monitorulOficial: moSource ? { availability: moSource.availability, checkedAt: moSource.availabilityCheckedAt?.toISOString() ?? null } : null,
      },
    };
  }
}

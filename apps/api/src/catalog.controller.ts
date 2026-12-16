import type { Db } from "@lege/db";
import { Controller, Get, Inject, Query } from "@nestjs/common";
import { z } from "zod";
import { DB } from "./infra.module.js";
import { ZodPipe } from "./zod.js";

const ChangesQuery = z.object({ limit: z.coerce.number().int().min(1).max(100).default(30) });

/** Site-wide listings: latest stored texts and catalogue counts. */
@Controller("v1")
export class CatalogController {
  constructor(@Inject(DB) private readonly db: Db) {}

  /** Newest versions stored, across acts (system time: when we stored them). */
  @Get("changes")
  async changes(@Query(new ZodPipe(ChangesQuery)) q: z.infer<typeof ChangesQuery>) {
    const versions = await this.db.legalActVersion.findMany({
      orderBy: [{ createdAt: "desc" }, { id: "asc" }],
      take: q.limit,
      select: {
        id: true,
        sequence: true,
        kind: true,
        validationStatus: true,
        createdAt: true,
        validFrom: true,
        legalAct: { select: { id: true, slug: true, title: true, actType: true, actNumber: true, actYear: true, currentVersionId: true, validationStatus: true } },
      },
    });
    return {
      items: versions.map(({ legalAct, ...v }) => ({
        sequence: v.sequence,
        kind: v.kind,
        validationStatus: v.validationStatus,
        storedAt: v.createdAt.toISOString(),
        validFrom: v.validFrom ? v.validFrom.toISOString().slice(0, 10) : null,
        isCurrent: legalAct.currentVersionId === v.id,
        act: { id: legalAct.id, slug: legalAct.slug, title: legalAct.title, actType: legalAct.actType, actNumber: legalAct.actNumber, actYear: legalAct.actYear, validationStatus: legalAct.validationStatus },
      })),
    };
  }

  @Get("stats")
  async stats() {
    const [acts, byType, byStatus, lastFetch, sources] = await Promise.all([
      this.db.legalAct.count(),
      this.db.legalAct.groupBy({ by: ["actType"], _count: { _all: true }, orderBy: { _count: { actType: "desc" } } }),
      this.db.legalAct.groupBy({ by: ["validationStatus"], _count: { _all: true } }),
      this.db.legalAct.aggregate({ _max: { lastFetchedAt: true, lastVerifiedAt: true } }),
      this.db.legislativeSource.findMany({ where: { authoritative: true }, select: { code: true, name: true, baseUrl: true, availability: true, availabilityCheckedAt: true } }),
    ]);
    return {
      acts,
      byType: byType.map((t) => ({ actType: t.actType, count: t._count._all })),
      byValidationStatus: Object.fromEntries(byStatus.map((s) => [s.validationStatus, s._count._all])),
      lastFetchedAt: lastFetch._max.lastFetchedAt?.toISOString() ?? null,
      lastVerifiedAt: lastFetch._max.lastVerifiedAt?.toISOString() ?? null,
      sources: sources.map((s) => ({ ...s, availabilityCheckedAt: s.availabilityCheckedAt?.toISOString() ?? null })),
    };
  }
}

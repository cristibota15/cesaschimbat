import { actLinks, consolidatedCodes, displayText, gazettePart, type DayLink } from "@lege/core";
import { Prisma, type ActType, type Db } from "@lege/db";
import { Controller, Get, Inject, NotFoundException, Param, Query } from "@nestjs/common";
import { z } from "zod";
import { API_CONFIG, type ApiConfig } from "./config.js";
import { DB } from "./infra.module.js";
import { ZodPipe } from "./zod.js";

const Day = z.iso.date();
const DaysQuery = z.object({
  /** Only days before this one (paging). */
  before: Day.optional(),
  limit: z.coerce.number().int().min(1).max(60).default(14),
});

const iso = (d: Date) => d.toISOString().slice(0, 10);
const utc = (day: string) => new Date(`${day}T00:00:00Z`);

/** Most of an act's text read for links: changes come first, annexes can hold a million characters. */
const TEXT_LIMIT = 400_000;
const NEW_TEXT_LIMIT = 1500;
const CHANGES_LIMIT = 80;

/** Keys of the consolidated codes, by the act that adopted them. */
const CODE_KEYS = new Map<string, string>(consolidatedCodes().flatMap((c) => c.records.filter((r) => r.number).map((r) => [`${r.actType}|${r.number}|${r.year}`, c.key] as const)));

const TYPE_ORDER: ActType[] = ["CONSTITUTIE", "LEGE_CONSTITUTIONALA", "COD", "LEGE", "ORDONANTA_URGENTA", "ORDONANTA", "HOTARARE_GUVERN", "HOTARARE", "ORDIN"];
const rank = (t: ActType) => (TYPE_ORDER.includes(t) ? TYPE_ORDER.indexOf(t) : TYPE_ORDER.length);

/**
 * What Monitorul Oficial, Partea I published each day and what each act does
 * to other acts. Acts come from legislatie.just.ro; acts only listed on the
 * gazette's home page so far are returned as notices, without text. Links are
 * read by a parser from the title and text: hints, always shown with the source.
 */
@Controller("v1/days")
export class DaysController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  @Get()
  async list(@Query(new ZodPipe(DaysQuery)) q: z.infer<typeof DaysQuery>) {
    const from = utc(this.config.DAYS_FROM);
    const before = utc(q.before ?? iso(new Date(Date.now() + 86_400_000)));
    const rows = await this.db.$queryRaw<Array<{ day: Date; acts: number; pending: number; issues: number }>>(Prisma.sql`
      SELECT day, sum(acts)::int AS acts, sum(pending)::int AS pending, count(DISTINCT issue)::int AS issues
      FROM (
        SELECT p."publicationDate" AS day, p.number AS issue, 1 AS acts, 0 AS pending
        FROM "LegalAct" a JOIN "OfficialPublication" p ON p.id = a."publicationId"
        WHERE p.name = 'Monitorul Oficial' AND p."publicationDate" >= ${from} AND p."publicationDate" < ${before}
        UNION ALL
        SELECT n."issueDate", n."issueNumber", 0, 1 FROM "MonitorulOficialNotice" n
        WHERE n."legalActId" IS NULL AND n."issueDate" >= ${from} AND n."issueDate" < ${before}
      ) x
      GROUP BY day ORDER BY day DESC LIMIT ${q.limit + 1}`);
    const items = rows.slice(0, q.limit).map((r) => ({ date: iso(r.day), acts: r.acts, pending: r.pending, issues: r.issues }));
    return { from: this.config.DAYS_FROM, items, nextBefore: rows.length > q.limit ? items.at(-1)!.date : null };
  }

  @Get(":date")
  async day(@Param("date", new ZodPipe(Day)) date: string) {
    if (date < this.config.DAYS_FROM) throw new NotFoundException({ error: "DAY_NOT_COVERED", message: "Istoricul nu acoperă această zi." });
    const day = utc(date);
    const [acts, notices] = await Promise.all([
      this.db.legalAct.findMany({
        where: { publication: { name: "Monitorul Oficial", publicationDate: day } },
        select: {
          id: true,
          slug: true,
          title: true,
          actType: true,
          actNumber: true,
          actYear: true,
          issuingAuthority: true,
          sourceUrl: true,
          currentVersionId: true,
          publication: { select: { name: true, part: true, number: true } },
        },
      }),
      this.db.monitorulOficialNotice.findMany({ where: { issueDate: day, legalActId: null }, orderBy: [{ issueNumber: "asc" }, { firstSeenAt: "asc" }] }),
    ]);
    if (!acts.length && !notices.length) throw new NotFoundException({ error: "DAY_EMPTY", message: "Nu avem acte pentru această zi." });

    const texts = await this.changingTexts(acts.map((a) => a.currentVersionId).filter((id): id is string => !!id));
    const read = acts.map((a) => ({
      act: a,
      links: actLinks({ actType: a.actType, actNumber: a.actNumber, actYear: a.actYear, title: a.title, text: a.currentVersionId ? (texts.get(a.currentVersionId) ?? null) : null }),
    }));
    const pending = notices.map((n) => {
      const actType = noticeType(n.title);
      return { notice: n, actType, links: actLinks({ actType, actNumber: n.actNumber, actYear: n.actDate?.getUTCFullYear() ?? null, title: n.title }) };
    });
    const ready = new Set((await this.db.consolidatedText.findMany({ where: { isCurrent: true }, select: { watchKey: true } })).map((t) => t.watchKey));
    const targets = await this.targets([...read, ...pending].flatMap((x) => x.links));
    const view = (l: DayLink) => {
      const k = `${l.actType}|${l.number}|${l.year}`;
      const code = CODE_KEYS.get(k);
      return {
        kind: l.kind,
        name: l.name,
        commonName: l.commonName,
        subject: l.commonName ? null : l.subject,
        code: code && ready.has(code) ? code : null,
        slug: targets.get(k) ?? null,
        foundIn: l.foundIn,
        changeCount: l.changes.length,
        changes: l.changes.slice(0, CHANGES_LIMIT).map((c) => {
          const text = c.newText ? displayText(c.newText) : null;
          return { op: c.op, label: c.label, newText: text ? text.slice(0, NEW_TEXT_LIMIT) : null, cut: !!text && text.length > NEW_TEXT_LIMIT };
        }),
      };
    };

    return {
      date,
      acts: read
        .sort((a, b) => rank(a.act.actType) - rank(b.act.actType) || Number(a.act.actNumber ?? 1e9) - Number(b.act.actNumber ?? 1e9) || a.act.slug.localeCompare(b.act.slug))
        .map(({ act, links }) => ({
          slug: act.slug,
          title: act.title,
          actType: act.actType,
          actNumber: act.actNumber,
          actYear: act.actYear,
          issuer: act.issuingAuthority,
          sourceUrl: act.sourceUrl,
          issue: act.publication ? { number: act.publication.number, part: gazettePart(act.publication) } : null,
          links: links.map(view),
        })),
      pending: pending.map(({ notice, links }) => ({
        id: notice.id,
        title: notice.title,
        issuer: notice.issuer,
        actNumber: notice.actNumber,
        issue: { number: notice.issueNumber, part: notice.part },
        issueUrl: notice.issueUrl,
        links: links.map(view),
      })),
    };
  }

  /** The beginning of the texts that change something; the others are not worth reading. */
  private async changingTexts(versionIds: string[]): Promise<Map<string, string>> {
    if (!versionIds.length) return new Map();
    const rows = await this.db.$queryRaw<Array<{ id: string; text: string }>>(Prisma.sql`
      SELECT v.id::text AS id, left(v."normalizedContent", ${TEXT_LIMIT}::int) AS text
      FROM "LegalActVersion" v JOIN "LegalAct" a ON a."currentVersionId" = v.id
      WHERE v.id IN (${Prisma.join(versionIds.map((id) => Prisma.sql`${id}::uuid`))})
        AND a."actType"::text NOT IN ('DECIZIE_CCR', 'DECRET')
        AND v."normalizedContent" ~ 'se (modific|complet|abrog|introduc)|încetează aplicabilitatea'`);
    return new Map(rows.map((r) => [r.id, r.text]));
  }

  /** Our page of each act a link names, when exactly one stored act fits. */
  private async targets(links: DayLink[]): Promise<Map<string, string>> {
    const refs = [...new Map(links.filter((l) => l.actType).map((l) => [`${l.actType}|${l.number}|${l.year}`, l])).values()];
    // Orders and decisions share numbers across issuers: a number and a year do not say which one is meant.
    const exact = refs.filter((l) => ["LEGE", "ORDONANTA_URGENTA", "ORDONANTA", "HOTARARE_GUVERN"].includes(l.actType!));
    if (!exact.length) return new Map();
    const rows = await this.db.legalAct.findMany({
      where: { OR: exact.map((l) => ({ actType: l.actType!, actNumber: l.number, actYear: l.year })) },
      select: { slug: true, actType: true, actNumber: true, actYear: true },
    });
    const found = new Map<string, string | null>();
    for (const r of rows) {
      const k = `${r.actType}|${r.actNumber}|${r.actYear}`;
      found.set(k, found.has(k) ? null : r.slug);
    }
    return new Map([...found].filter((e): e is [string, string] => e[1] !== null));
  }
}

/** A gazette notice states the type as the first words of its title. */
function noticeType(title: string): ActType {
  const t = title.trim().toLowerCase();
  if (/^lege/.test(t)) return "LEGE";
  if (/^ordonan\S+ de urgen/.test(t)) return "ORDONANTA_URGENTA";
  if (/^ordonan/.test(t)) return "ORDONANTA";
  if (/^decret/.test(t)) return "DECRET";
  if (/^decizi/.test(t)) return /neconstitu/.test(t) ? "DECIZIE_CCR" : "DECIZIE";
  if (/^ordin/.test(t)) return "ORDIN";
  if (/^hot/.test(t)) return "HOTARARE_GUVERN";
  if (/^rectificare/.test(t)) return "RECTIFICARE";
  return "OTHER";
}

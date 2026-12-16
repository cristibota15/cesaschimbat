import type { Db, Prisma, WatchMatchKind } from "@lege/db";
import { sha256 } from "../hash.js";
import { errorCode } from "../http/errors.js";
import { jobLog } from "../ingest/import-runner.js";
import { lockAct } from "../ingest/ingest-record.js";
import { markRawFailed, markRawParsed, storeRawDocument } from "../ingest/raw-store.js";
import { silentLogger, type Logger } from "../logger.js";
import {
  MO_BASE_URL,
  MO_HOME_KEY,
  MO_SOURCE_CODE,
  parseLatestActs,
  type MoLatestAct,
  type MonitorulOficialClient,
} from "../providers/monitorul-oficial/latest-acts.js";
import { mapActType } from "../text/act-type.js";
import { formatIso, toUtcDate } from "../text/romanian-dates.js";
import { classifyForWatch, WATCH_RULES_VERSION } from "./classify.js";
import { isWatchedRecord, watchedAct, type WatchedActSpec } from "./scope.js";

type Tx = Prisma.TransactionClient;

/** "I bis" for a Partea I bis issue number ("963 bis"), else the stated part. */
export function gazettePart(pub: { name: string; part: string | null; number: string }): string | null {
  if (pub.name !== "Monitorul Oficial") return pub.part;
  if (/\sbis$/i.test(pub.number)) return "I bis";
  return pub.part;
}

/** The stored records of a watched act (enacting act and the code/norm text record). */
export async function resolveWatchedRecords(db: Db | Tx, spec: WatchedActSpec) {
  const acts = await db.legalAct.findMany({
    where: { OR: spec.records.map((r) => ({ actType: r.actType, actYear: r.year, ...(r.number === null ? { OR: [{ actNumber: null }, { actNumber: "0" }] } : { actNumber: r.number }) })) },
    select: {
      id: true,
      slug: true,
      title: true,
      actType: true,
      actNumber: true,
      actYear: true,
      validationStatus: true,
      lastVerifiedAt: true,
      currentVersion: { select: { kind: true, sequence: true } },
    },
    orderBy: { createdAt: "asc" },
  });
  return acts.filter((a) => isWatchedRecord(spec, a));
}

async function notifyWatchFollowers(tx: Tx, spec: WatchedActSpec, kind: string, payload: Record<string, unknown>): Promise<number> {
  const records = await resolveWatchedRecords(tx, spec);
  if (!records.length) return 0;
  const followers = await tx.userLegislativeAlert.findMany({
    where: { legalActId: { in: records.map((r) => r.id) }, active: true, user: { deletedAt: null } },
    select: { userId: true },
  });
  const users = [...new Set(followers.map((f) => f.userId))];
  if (!users.length) return 0;
  await tx.notification.createMany({
    data: users.map((userId) => ({ userId, kind, payload: { watchKey: spec.key, commonName: spec.commonName, ...payload } as Prisma.InputJsonValue })),
  });
  return users.length;
}

export interface ClassifySummary {
  examined: number;
  created: number;
  updated: number;
  removed: number;
  notified: number;
  noticesLinked: number;
}

const BATCH = 25;

/**
 * Reads every act changed since the last run (or all acts after a rules
 * change) and stores how it relates to the watched acts. Database only; never
 * contacts a source. Followers of a watched act are told about a new
 * amendment, repeal, implementing act, interpretation, correction or
 * republication in the transaction that records it. Mentions are stored but
 * not announced.
 */
export async function classifyWatchedActs(db: Db, opts: { logger?: Logger; limit?: number; all?: boolean } = {}): Promise<ClassifySummary> {
  const logger = opts.logger ?? silentLogger;
  const summary: ClassifySummary = { examined: 0, created: 0, updated: 0, removed: 0, notified: 0, noticesLinked: 0 };
  {
    for (const source of await db.legislativeSource.findMany({ select: { id: true } })) {
      const key = `watch:classify:v${WATCH_RULES_VERSION}`;
      const cp = opts.all ? null : await db.syncCheckpoint.findUnique({ where: { sourceId_key: { sourceId: source.id, key } } });
      let cursor = (cp?.cursor as { updatedAt?: string; id?: string } | null) ?? null;
      for (;;) {
        if (opts.limit && summary.examined >= opts.limit) break;
        const after: Prisma.LegalActWhereInput = cursor?.updatedAt
          ? { OR: [{ updatedAt: { gt: new Date(cursor.updatedAt) } }, { updatedAt: new Date(cursor.updatedAt), id: { gt: cursor.id ?? "" } }] }
          : {};
        const acts = await db.legalAct.findMany({
          where: { sourceId: source.id, ...after },
          orderBy: [{ updatedAt: "asc" }, { id: "asc" }],
          take: BATCH,
          select: {
            id: true,
            sourceIdentifier: true,
            slug: true,
            title: true,
            actType: true,
            actNumber: true,
            actYear: true,
            updatedAt: true,
            publication: { select: { name: true, part: true, number: true, publicationDate: true } },
            currentVersion: { select: { kind: true, normalizedContent: true } },
          },
        });
        if (!acts.length) break;
        for (const act of acts) {
          summary.examined++;
          const results = classifyForWatch({
            actType: act.actType,
            actNumber: act.actNumber,
            actYear: act.actYear,
            title: act.title,
            text: act.currentVersion?.normalizedContent ?? null,
            ...(act.currentVersion?.kind === "REPUBLICATION" ? { republication: true } : {}),
          });
          const publication = act.publication
            ? { number: act.publication.number, date: act.publication.publicationDate.toISOString().slice(0, 10), part: gazettePart(act.publication) }
            : null;
          await db.$transaction(async (tx) => {
            // Same per-act lock as ingestion: concurrent runs serialise on the act, never duplicate a match.
            await lockAct(tx, source.id, act.sourceIdentifier);
            const existing = await tx.watchMatch.findMany({ where: { legalActId: act.id } });
            const keep = new Set(results.map((r) => r.watchKey));
            const stale = existing.filter((e) => !keep.has(e.watchKey));
            if (stale.length) {
              await tx.watchMatch.deleteMany({ where: { id: { in: stale.map((s) => s.id) } } });
              summary.removed += stale.length;
            }
            for (const r of results) {
              const spec = watchedAct(r.watchKey);
              if (!spec) continue;
              const prev = existing.find((e) => e.watchKey === r.watchKey);
              const data = { kind: r.kind, confidence: r.confidence, foundIn: r.foundIn, evidence: r.evidence, detectedBy: "TEXT_PARSER" as const, ruleVersion: WATCH_RULES_VERSION };
              if (!prev) {
                await tx.watchMatch.create({ data: { watchKey: r.watchKey, legalActId: act.id, ...data } });
                summary.created++;
              } else if (prev.kind !== r.kind || prev.confidence !== r.confidence || prev.evidence !== r.evidence || prev.ruleVersion !== WATCH_RULES_VERSION) {
                await tx.watchMatch.update({ where: { id: prev.id }, data });
                summary.updated++;
              } else continue;
              // Announce once: when first found, or when a mention turns out to be a real change.
              if (r.kind !== "MENTIONS" && (!prev || prev.kind === "MENTIONS")) {
                summary.notified += await notifyWatchFollowers(tx, spec, "watch.update", {
                  kind: r.kind,
                  actId: act.id,
                  slug: act.slug,
                  title: act.title,
                  publication,
                });
              }
            }
          });
          cursor = { updatedAt: act.updatedAt.toISOString(), id: act.id };
        }
        await db.syncCheckpoint.upsert({
          where: { sourceId_key: { sourceId: source.id, key } },
          create: { sourceId: source.id, key, cursor: cursor as Prisma.InputJsonValue },
          update: { cursor: cursor as Prisma.InputJsonValue },
        });
        if (acts.length < BATCH) break;
      }
    }
    summary.noticesLinked = await linkMoNotices(db);
    logger.info({ ...summary }, "watch classification done");
    return summary;
  }
}

/**
 * Links Monitorul Oficial notices to the act whose text arrived from
 * legislatie.just.ro: same issue (number and date) and, when the notice has
 * one, the same act number. Linked only when exactly one act fits.
 */
export async function linkMoNotices(db: Db): Promise<number> {
  const pending = await db.monitorulOficialNotice.findMany({
    where: { legalActId: null, issueDate: { gte: new Date(Date.now() - 180 * 86_400_000) } },
    select: { id: true, issueNumber: true, issueDate: true, actNumber: true },
  });
  let linked = 0;
  for (const n of pending) {
    const candidates = await db.legalAct.findMany({
      where: {
        publication: { name: "Monitorul Oficial", number: n.issueNumber, publicationDate: n.issueDate },
        ...(n.actNumber ? { actNumber: n.actNumber } : {}),
      },
      select: { id: true },
      take: 2,
    });
    if (candidates.length !== 1) continue;
    await db.monitorulOficialNotice.update({ where: { id: n.id }, data: { legalActId: candidates[0]!.id, linkedAt: new Date() } });
    linked++;
  }
  return linked;
}

export function noticeIdentity(r: MoLatestAct): string {
  return sha256(JSON.stringify([r.issueNumber, formatIso(r.issueDate), r.issuer, r.title, r.actNumber]));
}

/** The relation a notice title shows to the watched acts (title only; there is no text yet). */
export function classifyNotice(r: MoLatestAct): { watchKeys: string[]; kind: WatchMatchKind | null; announce: string[] } {
  const results = classifyForWatch({
    actType: mapActType(r.title, r.issuer),
    actNumber: r.actNumber,
    actYear: r.actDate?.year ?? r.issueDate.year,
    title: r.title,
  });
  const order: WatchMatchKind[] = ["REPUBLISHES", "AMENDS", "REPEALS", "CORRECTS", "INTERPRETS", "IMPLEMENTS", "MENTIONS"];
  const best = results.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind))[0];
  return { watchKeys: results.map((x) => x.watchKey), kind: best?.kind ?? null, announce: results.filter((x) => x.kind !== "MENTIONS").map((x) => x.watchKey) };
}

export interface MoCheckSummary {
  importJobId: string;
  status: "SUCCEEDED" | "FAILED";
  listed: number;
  newNotices: number;
  watched: number;
  notified: number;
  linked: number;
  /** Every listed act was new: more acts than the block shows may have appeared since the last read. */
  possibleGap: boolean;
  failures: number;
}

export async function ensureMoSource(db: Db) {
  return db.legislativeSource.upsert({
    where: { code: MO_SOURCE_CODE },
    create: {
      code: MO_SOURCE_CODE,
      name: "Monitorul Oficial — pagina principală (ultimele acte, Partea I)",
      baseUrl: MO_BASE_URL,
      // Metadata only: no text from here ever becomes a version.
      authoritative: false,
    },
    update: {},
  });
}

/**
 * One read of the monitoruloficial.ro home page: store the page as received,
 * record each listed act as a notice, tell followers of a watched act when a
 * listed act names it, and link notices whose text has already arrived.
 */
export async function runMoLatestCheck(args: { db: Db; client: MonitorulOficialClient; logger?: Logger; triggeredBy: string; signal?: AbortSignal }): Promise<MoCheckSummary> {
  const { db } = args;
  const logger = args.logger ?? silentLogger;
  const source = await ensureMoSource(db);
  const job = await db.importJob.create({
    data: { sourceId: source.id, kind: "INCREMENTAL", status: "RUNNING", params: { page: MO_HOME_KEY }, triggeredBy: args.triggeredBy, startedAt: new Date(), attempts: 1 },
  });
  const summary: MoCheckSummary = { importJobId: job.id, status: "FAILED", listed: 0, newNotices: 0, watched: 0, notified: 0, linked: 0, possibleGap: false, failures: 0 };
  const finish = async (status: "SUCCEEDED" | "FAILED", error?: { code: string; message: string }) => {
    summary.status = status;
    await db.importJob.update({
      where: { id: job.id },
      data: { status, finishedAt: new Date(), pagesFetched: 1, recordsSeen: summary.listed, recordsFailed: summary.failures, ...(error ? { errorCode: error.code, errorMessage: error.message.slice(0, 2000) } : {}) },
    });
    return summary;
  };

  let page;
  try {
    page = await args.client.fetchHome(args.signal);
  } catch (err) {
    const code = errorCode(err);
    const message = err instanceof Error ? err.message : String(err);
    await db.legislativeSource.update({
      where: { id: source.id },
      data: { availability: code === "SOURCE_ACCESS_DENIED" ? "ACCESS_DENIED" : "UNAVAILABLE", availabilityDetail: message.slice(0, 1000), availabilityCheckedAt: new Date() },
    });
    await jobLog(db, job.id, "ERROR", "mo.fetch_failed", message, { code });
    await finish("FAILED", { code, message });
    throw err;
  }

  const { doc } = await storeRawDocument(db, {
    sourceId: source.id,
    kind: "DOCUMENT_PAGE",
    sourceKey: MO_HOME_KEY,
    body: page.body,
    fetchedAt: page.fetchedAt,
    httpStatus: page.httpStatus,
    contentType: page.contentType,
    requestSummary: { url: page.url },
    importJobId: job.id,
  });
  const parsed = parseLatestActs(page.body, MO_BASE_URL);
  summary.listed = parsed.records.length;
  summary.failures = parsed.failures.length;
  for (const f of parsed.failures) await jobLog(db, job.id, "WARN", "mo.record_unparsed", f.reason, { index: f.index, fragment: f.fragment.slice(0, 1000) });

  if (!parsed.blockFound || parsed.records.length === 0) {
    // A redesign must be loud, never a silent "nothing new today".
    const message = parsed.blockFound ? "Latest-acts block found but no act could be read" : "Latest-acts block not found on the home page";
    await markRawFailed(db, doc.id, message);
    await db.legislativeSource.update({ where: { id: source.id }, data: { availability: "DEGRADED", availabilityDetail: message, availabilityCheckedAt: new Date() } });
    await jobLog(db, job.id, "ERROR", "mo.latest_empty", message, { rawSourceDocumentId: doc.id });
    logger.error({ importJobId: job.id }, message);
    return finish("FAILED", { code: "SOURCE_FORMAT_CHANGED", message });
  }
  await markRawParsed(db, doc.id);
  await db.legislativeSource.update({
    where: { id: source.id },
    data: { availability: "AVAILABLE", availabilityDetail: `${parsed.records.length} act(s) listed`, availabilityCheckedAt: new Date() },
  });

  const hadEarlierRun = (await db.monitorulOficialNotice.count()) > 0;
  const now = new Date();
  let alreadyKnown = 0;
  for (const r of parsed.records) {
    const identityHash = noticeIdentity(r);
    const existing = await db.monitorulOficialNotice.findUnique({ where: { identityHash }, select: { id: true } });
    if (existing) {
      alreadyKnown++;
      await db.monitorulOficialNotice.update({ where: { id: existing.id }, data: { lastSeenAt: now } });
      continue;
    }
    const { watchKeys, kind, announce } = classifyNotice(r);
    await db.$transaction(async (tx) => {
      const created = await tx.monitorulOficialNotice.create({
        data: {
          issueNumber: r.issueNumber,
          issueDate: toUtcDate(r.issueDate),
          part: r.part,
          issuer: r.issuer,
          title: r.title,
          actNumber: r.actNumber,
          actDate: r.actDate ? toUtcDate(r.actDate) : null,
          issueUrl: r.issueUrl,
          identityHash,
          watchKeys,
          watchKind: kind,
          rawSourceDocumentId: doc.id,
          firstSeenAt: now,
          lastSeenAt: now,
        },
      });
      summary.newNotices++;
      if (!watchKeys.length) return;
      summary.watched++;
      for (const key of announce) {
        const spec = watchedAct(key);
        if (!spec) continue;
        summary.notified += await notifyWatchFollowers(tx, spec, "watch.mo_notice", {
          kind,
          noticeId: created.id,
          title: r.title,
          issuer: r.issuer,
          issue: { number: r.issueNumber, date: formatIso(r.issueDate), part: r.part },
        });
      }
    });
  }
  summary.possibleGap = hadEarlierRun && alreadyKnown === 0;
  if (summary.possibleGap) {
    await jobLog(db, job.id, "WARN", "mo.possible_gap", "No listed act was seen before: more acts than the block shows may have been published since the last read. The daily legislatie.just.ro watch remains the complete record.");
  }
  summary.linked = await linkMoNotices(db);
  await jobLog(db, job.id, "INFO", "mo.checked", `${summary.listed} listed, ${summary.newNotices} new, ${summary.watched} about watched acts`, { ...summary });
  return finish("SUCCEEDED");
}

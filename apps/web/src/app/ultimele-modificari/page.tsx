import type { Metadata } from "next";
import Link from "next/link";
import { connection } from "next/server";
import { FollowButton } from "@/components/act/FollowButton";
import { getCodeChanges, getCodes, getWatchFeed } from "@/lib/api";
import { FEATURES } from "@/lib/features";
import { formatDate, formatDateTime } from "@/lib/format";
import { actReference, WATCH_KIND_LABEL } from "@/lib/labels";
import { groupNotices, groupUpdates, type LatestAct, type LatestNotice } from "@/lib/latest";
import type { CodeChange, WatchedAct } from "@/lib/types";
import { actPath, amendmentsPath, codeArticlePath, codePath, firstParam, LATEST_PATH, latestPath, provisionAnchorId } from "@/lib/urls";

export const metadata: Metadata = {
  title: "Ultimele modificări ale codurilor",
  alternates: { canonical: LATEST_PATH },
  description:
    "Cele mai noi acte din Monitorul Oficial care modifică Codul fiscal, Codul civil, Codul penal, Codul muncii și codurile de procedură, cu articolele schimbate.",
};

type SP = Promise<Record<string, string | string[] | undefined>>;

/** The API keeps the fiscal codes and the other codes as two scopes; this page shows them together. */
const SCOPES = ["fiscal", "coduri"] as const;
const CHANGING = "AMENDS,REPEALS,CORRECTS,REPUBLISHES";
const APPLYING = "IMPLEMENTS,INTERPRETS";
/** Acts shown; each feed returns at most 50, newest first. */
const MAX_ACTS = 50;
const MAX_ARTICLES = 8;

function issueLabel(issue: { number: string | null; date: string | null; part: string | null }): string {
  const number = issue.number ? `M. Of. nr. ${issue.number}` : "Monitorul Oficial";
  const date = formatDate(issue.date);
  return date ? `${number} din ${date}` : number;
}

type CodeNames = Map<string, { name: string; readable: boolean }>;

function Relations({ relations, codes }: { relations: LatestAct["relations"]; codes: CodeNames }) {
  return (
    <ul className="day-links">
      {relations.map((r) => {
        const code = codes.get(r.watchKey);
        return (
          <li key={r.watchKey}>
            <p className="day-link">
              <span className={`day-kind day-kind-${r.kind.toLowerCase()}`}>{WATCH_KIND_LABEL[r.kind]}</span>{" "}
              {code?.readable ? <Link href={codePath(r.watchKey)}>{code.name}</Link> : <strong>{code?.name ?? r.watchKey}</strong>}
            </p>
          </li>
        );
      })}
    </ul>
  );
}

function Act({ a, codes, changes }: { a: LatestAct; codes: CodeNames; changes: Array<{ code: string; change: CodeChange }> }) {
  const inForce = formatDate(a.act.entryIntoForceDate);
  const amends = a.relations.some((r) => r.kind === "AMENDS" || r.kind === "REPEALS");
  return (
    <li className="act-item">
      <div className="act-item-meta">
        <span>{actReference(a.act)}</span>
        {a.act.publication ? <span>{issueLabel(a.act.publication)}</span> : null}
        {inForce ? <span>în vigoare din {inForce}</span> : null}
      </div>
      <h3 className="act-item-title">
        <Link href={actPath(a.act.slug)}>{a.act.title}</Link>
      </h3>
      <Relations relations={a.relations} codes={codes} />
      {changes.length ? (
        <ul className="change-links" aria-label="Prevederi schimbate">
          {changes.slice(0, MAX_ARTICLES).map(({ code, change }) => (
            <li key={`${code}|${change.articleKey}|${change.provisionKey}`}>
              <Link href={`${codeArticlePath(code, change.articleKey)}#${provisionAnchorId(change.provisionKey)}`}>{change.label}</Link>
            </li>
          ))}
          {changes.length > MAX_ARTICLES ? <li className="muted">și altele</li> : null}
        </ul>
      ) : null}
      {amends ? (
        <p>
          <Link href={amendmentsPath(a.act.slug)}>Vezi versiunea veche și versiunea nouă</Link>
        </p>
      ) : null}
    </li>
  );
}

function Notice({ n, codes }: { n: LatestNotice; codes: CodeNames }) {
  return (
    <li className="act-item">
      <div className="act-item-meta">
        {n.issuer ? <span>{n.issuer}</span> : null}
        {n.actNumber ? <span>nr. {n.actNumber}</span> : null}
        <span>{issueLabel(n.issue)}</span>
        {n.issueUrl ? (
          <a href={n.issueUrl} rel="external noopener">
            sursa
          </a>
        ) : null}
      </div>
      <h3 className="act-item-title">{n.title}</h3>
      <Relations relations={n.watchKeys.map((watchKey) => ({ watchKey, kind: n.kind }))} codes={codes} />
    </li>
  );
}

/** The record to favorite for a code: its text record rather than the law that approves it. */
function favoriteRecord(a: WatchedAct): WatchedAct["records"][number] | undefined {
  return a.records.find((r) => r.actType === "COD" || r.actType === "NORMA") ?? a.records[0];
}

/** Changed provisions by amending act, from the consolidated codes. A code that cannot be read only loses its article links. */
async function changesByAct(keys: string[]): Promise<Map<string, Array<{ code: string; change: CodeChange }>>> {
  const lists = await Promise.all(
    keys.map(async (code) => {
      const r = await getCodeChanges(code, 1, 30).catch(() => null);
      return (r?.items ?? []).map((change) => ({ code, change }));
    }),
  );
  const map = new Map<string, Array<{ code: string; change: CodeChange }>>();
  for (const x of lists.flat()) {
    const slug = x.change.byAct?.slug;
    if (slug) map.set(slug, [...(map.get(slug) ?? []), x]);
  }
  return map;
}

export default async function LatestChangesPage({ searchParams }: { searchParams: SP }) {
  await connection();
  const sp = await searchParams;
  const applying = firstParam(sp["tip"]) === "aplicare";
  const kinds = applying ? APPLYING : CHANGING;
  const [summaries, all] = await Promise.all([getCodes(), Promise.all(SCOPES.map((s) => getWatchFeed(s, undefined, kinds)))]);

  const watched = all.flatMap((f) => f.acts);
  const readable = new Set(summaries.items.filter((c) => c.asOf).map((c) => c.key));
  const codes: CodeNames = new Map(watched.map((a) => [a.key, { name: a.commonName, readable: readable.has(a.key) }]));
  // "act" is the parameter of the old /fiscal links, still found in notifications.
  const active = watched.find((a) => a.key === firstParam(sp["act"]));
  const feeds = active ? [await getWatchFeed(all.find((f) => f.acts.includes(active))!.scope, active.key, kinds)] : all;

  const acts = groupUpdates(feeds.flatMap((f) => f.updates)).slice(0, MAX_ACTS);
  const notices = groupNotices(feeds.flatMap((f) => f.notices), kinds.split(","));
  const changes = applying ? new Map<string, never[]>() : await changesByAct(active ? [active.key].filter((k) => readable.has(k)) : [...readable]);
  const checkedAt = all[0]?.status.monitorulOficial?.checkedAt;
  const favorite = FEATURES.accounts && active ? favoriteRecord(active) : undefined;

  return (
    <div className="page">
      <header className="page-header">
        <h1>Ultimele modificări</h1>
        <p className="lead">
          {applying
            ? "Cele mai noi decizii care interpretează codurile și acte care le pun în aplicare, în ordinea publicării în Monitorul Oficial."
            : "Cele mai noi acte care modifică codurile, în ordinea publicării în Monitorul Oficial. La fiecare vedeți ce cod schimbă și ce scria înainte."}
        </p>
        <p>
          Pentru toate legile, nu doar coduri: <Link href="/zile">istoricul pe zile</Link>.
        </p>
      </header>

      <nav className="latest-filters" aria-label="Filtre">
        <ul className="change-links" aria-label="Tipul actelor">
          <li>
            <Link href={latestPath({ act: active?.key })} aria-current={applying ? undefined : "true"}>
              Modificări
            </Link>
          </li>
          <li>
            <Link href={latestPath({ act: active?.key, applying: true })} aria-current={applying ? "true" : undefined}>
              Interpretări și aplicare
            </Link>
          </li>
        </ul>
        <ul className="change-links" aria-label="Codul">
          <li>
            <Link href={latestPath({ applying })} aria-current={active ? undefined : "true"}>
              Toate codurile
            </Link>
          </li>
          {watched
            .filter((a) => readable.has(a.key) || a.key === active?.key)
            .map((a) => (
              <li key={a.key}>
                <Link href={latestPath({ act: a.key, applying })} aria-current={a.key === active?.key ? "true" : undefined}>
                  {a.key === "normele-codului-fiscal" ? "Normele Codului fiscal" : a.commonName}
                </Link>
              </li>
            ))}
        </ul>
      </nav>
      {favorite ? <FollowButton actId={favorite.id} path={latestPath({ act: active?.key })} /> : null}

      {notices.length ? (
        <section className="latest-section" aria-labelledby="latest-notices">
          <h2 id="latest-notices" className="section-heading">
            Abia publicate, fără text încă
          </h2>
          <ol className="act-list">
            {notices.map((n) => (
              <Notice key={n.id} n={n} codes={codes} />
            ))}
          </ol>
        </section>
      ) : null}

      <section className="latest-section" aria-labelledby="latest-acts">
        <h2 id="latest-acts" className="section-heading">
          {applying ? "Interpretări și acte de aplicare" : "Acte care modifică codurile"}
        </h2>
        {acts.length ? (
          <ol className="act-list">
            {acts.map((a) => (
              <Act key={a.act.id} a={a} codes={codes} changes={changes.get(a.act.slug) ?? []} />
            ))}
          </ol>
        ) : (
          <p className="empty">Nu există acte de afișat pentru filtrele alese.</p>
        )}
      </section>

      <p className="fine">
        Legăturile dintre acte și coduri sunt citite automat din titlu și text și pot fi incomplete. Textele au caracter informativ; textul autentic este
        cel publicat în Monitorul Oficial.
        {checkedAt ? <> Monitorul Oficial verificat: {formatDateTime(checkedAt)}.</> : null}
      </p>
    </div>
  );
}

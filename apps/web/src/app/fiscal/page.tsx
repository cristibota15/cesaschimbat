import { FEATURES } from "@/lib/features";
import type { Metadata } from "next";
import Link from "next/link";
import { FollowButton } from "@/components/act/FollowButton";
import { ValidationBadge } from "@/components/Status";
import { getWatchFeed } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";
import { actReference, WATCH_KIND_LABEL } from "@/lib/labels";
import type { WatchedAct, WatchKey, WatchNotice, WatchUpdate } from "@/lib/types";
import { actPath, amendmentsPath, firstParam } from "@/lib/urls";

export const metadata: Metadata = {
  title: "Acte fiscale noi în Monitorul Oficial – actualizat zilnic",
  alternates: { canonical: "/fiscal" },
  description: "Modificări ale Codului fiscal, ale normelor sale metodologice și ale Codului de procedură fiscală, publicate în Monitorul Oficial.",
};

type SP = Promise<Record<string, string | string[] | undefined>>;

const WATCH_KEYS: readonly WatchKey[] = ["codul-fiscal", "normele-codului-fiscal", "codul-de-procedura-fiscala"];
const DEFAULT_KINDS = "AMENDS,REPEALS,IMPLEMENTS,INTERPRETS,CORRECTS,REPUBLISHES";

function issueLabel(number: string | null, date: string | null, part: string | null): string {
  let s = number ? `M. Of. nr. ${number}` : "Monitorul Oficial";
  const d = formatDate(date);
  if (d) s += ` din ${d}`;
  return part && part !== "I bis" ? `${s} (Partea ${part})` : s;
}

function Confidence({ confidence, foundIn }: { confidence: number; foundIn: string }) {
  return (
    <span className="muted">
      indiciu automat, încredere {Math.round(confidence * 100)}% ({foundIn === "title" ? "din titlu" : "din text"})
    </span>
  );
}

function Notice({ n, names }: { n: WatchNotice; names: Map<string, string> }) {
  const concerns = n.watchKeys.map((k) => names.get(k) ?? k).join(", ");
  return (
    <li className="act-item">
      <div className="act-item-meta">
        <span>{issueLabel(n.issue.number, n.issue.date, n.issue.part)}</span>
        {n.issue.part === "I bis" ? <span className="badge badge-kind">Partea I bis</span> : null}
        {n.issuer ? <span>{n.issuer}</span> : null}
        {n.actNumber ? <span>act nr. {n.actNumber}</span> : null}
      </div>
      <h3 className="act-item-title">{n.act ? <Link href={actPath(n.act.slug)}>{n.title}</Link> : n.title}</h3>
      <div className="badges">
        <span className="badge badge-kind">{WATCH_KIND_LABEL[n.kind] ?? n.kind}</span>
        {concerns ? <span className="muted">privește: {concerns}</span> : null}
      </div>
      <p className="muted">
        {n.act ? (
          <>Textul a fost preluat; vedeți pagina actului.</>
        ) : (
          <>Publicat în Monitorul Oficial; textul nu a fost încă preluat de pe legislatie.just.ro.</>
        )}
        {n.issueUrl ? (
          <>
            {" "}
            <a href={n.issueUrl} rel="external noopener">
              Pagina numărului pe monitoruloficial.ro
            </a>
          </>
        ) : null}
      </p>
    </li>
  );
}

function Update({ u, names }: { u: WatchUpdate; names: Map<string, string> }) {
  const a = u.act;
  const pub = a.publication;
  const inForce = formatDate(a.entryIntoForceDate);
  return (
    <li className="act-item">
      <div className="act-item-meta">
        <span>{actReference(a)}</span>
        {pub ? <span>{issueLabel(pub.number, pub.date, pub.part)}</span> : null}
        {pub?.part === "I bis" ? <span className="badge badge-kind">Partea I bis</span> : null}
        {inForce ? <span>în vigoare din {inForce}</span> : null}
      </div>
      <h3 className="act-item-title">
        <Link href={actPath(a.slug)}>{a.title}</Link>
      </h3>
      <div className="badges">
        <span className="badge badge-kind">{WATCH_KIND_LABEL[u.kind] ?? u.kind}</span>
        <span>{names.get(u.watchKey) ?? u.watchKey}</span>
        <ValidationBadge status={a.validationStatus} compact />
        {u.kind === "AMENDS" || u.kind === "REPEALS" ? <Link href={amendmentsPath(a.slug)}>Versiune veche vs nouă</Link> : null}
      </div>
      <details>
        <summary>De unde reiese</summary>
        <p>{u.evidence}</p>
        <Confidence confidence={u.confidence} foundIn={u.foundIn} />
      </details>
    </li>
  );
}

/**
 * The record to favorite for a watched act: its text record (the code or the
 * norms) rather than the law that approves it. Any record works: followers of
 * any of them are notified.
 */
function favoriteRecord(a: WatchedAct): WatchedAct["records"][number] | undefined {
  return a.records.find((r) => r.actType === "COD" || r.actType === "NORMA") ?? a.records[0];
}

export default async function FiscalPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const actParam = firstParam(sp["act"]);
  const active = WATCH_KEYS.find((k) => k === actParam);
  const mentions = firstParam(sp["mentions"]) === "1";
  const feed = await getWatchFeed("fiscal", active, mentions ? `${DEFAULT_KINDS},MENTIONS` : DEFAULT_KINDS);
  const names = new Map<string, string>(feed.acts.map((a) => [a.key, a.commonName]));
  const toggleParams = new URLSearchParams();
  if (active) toggleParams.set("act", active);
  if (!mentions) toggleParams.set("mentions", "1");
  const toggleQs = toggleParams.toString();
  const { lastWatchRunAt, monitorulOficial } = feed.status;

  return (
    <div className="page">
      <header className="page-header">
        <h1>Legislație fiscală</h1>
        <p className="lead">
          Acte publicate în Monitorul Oficial, Partea I și Partea I bis, care modifică sau completează Codul fiscal, normele sale metodologice și
          Codul de procedură fiscală. Relațiile dintre acte sunt indicii detectate automat din titluri și texte, nu constatări verificate.
        </p>
        <p className="authentic-note">
          Textul autentic este cel publicat în Monitorul Oficial. Acest site nu stabilește dacă actul este în vigoare și nu aplică modificările
          ulterioare asupra textului.
        </p>
      </header>

      <section aria-labelledby="fiscal-acts">
        <h2 id="fiscal-acts" className="section-heading">
          Actele urmărite
        </h2>
        {FEATURES.accounts ? (
          <p className="muted">
            Adăugați un act la favorite pentru a primi o notificare în cont, și pe e-mail dacă doriți, când apare un act care îl modifică, îl
            abrogă sau îl interpretează ori când este publicat ceva nou despre el în Monitorul Oficial.
          </p>
        ) : null}
        <div className="stack">
          {feed.acts.map((a) => (
            <div key={a.key} className="card">
              <h3>
                <Link href={`/fiscal?act=${a.key}`} aria-current={active === a.key ? "true" : undefined}>
                  {active === a.key ? <strong>{a.commonName}</strong> : a.commonName}
                </Link>
              </h3>
              <p className="muted">
                {a.citation}
                {active === a.key ? " (filtru activ)" : ""}
              </p>
              {FEATURES.accounts && favoriteRecord(a) ? <FollowButton actId={favoriteRecord(a)!.id} path="/fiscal" /> : null}
              {a.records.length ? (
                <ul>
                  {a.records.map((r) => (
                    <li key={r.id}>
                      <Link href={actPath(r.slug)}>{r.title}</Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">Textul nu a fost încă preluat.</p>
              )}
            </div>
          ))}
        </div>
        <p>
          {active ? (
            <Link href={mentions ? "/fiscal?mentions=1" : "/fiscal"}>Toate</Link>
          ) : (
            <strong aria-current="true">Toate</strong>
          )}
        </p>
      </section>

      {feed.notices.length ? (
        <section aria-labelledby="fiscal-notices">
          <h2 id="fiscal-notices" className="section-heading">
            Anunțate în Monitorul Oficial
          </h2>
          <ol className="act-list">
            {feed.notices.map((n) => (
              <Notice key={n.id} n={n} names={names} />
            ))}
          </ol>
        </section>
      ) : null}

      <section aria-labelledby="fiscal-updates">
        <h2 id="fiscal-updates" className="section-heading">
          Modificări și acte conexe
        </h2>
        <p>
          <Link href={toggleQs ? `/fiscal?${toggleQs}` : "/fiscal"}>
            {mentions ? "Ascundeți actele care doar menționează" : "Includeți și actele care doar menționează"}
          </Link>
        </p>
        {feed.updates.length ? (
          <ol className="act-list">
            {feed.updates.map((u) => (
              <Update key={`${u.watchKey}-${u.act.id}-${u.kind}`} u={u} names={names} />
            ))}
          </ol>
        ) : (
          <p className="empty">Nu există acte de afișat pentru filtrele alese.</p>
        )}
      </section>

      <p className="muted">
        {lastWatchRunAt ? <>Ultima verificare legislatie.just.ro: {formatDateTime(lastWatchRunAt)}. </> : null}
        {monitorulOficial?.checkedAt ? <>Monitorul Oficial verificat: {formatDateTime(monitorulOficial.checkedAt)}.</> : null}
      </p>
    </div>
  );
}

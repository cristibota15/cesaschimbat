import type { Metadata } from "next";
import Link from "next/link";
import { shortAct } from "@/components/code/UnitView";
import { getCodeChanges, getCodes } from "@/lib/api";
import { formatDate, formatNumber } from "@/lib/format";
import type { CodeChange, CodeSummary } from "@/lib/types";
import { codeArticlePath, codeChangesPath, codePath, provisionAnchorId } from "@/lib/urls";
import { connection } from "next/server";

export const metadata: Metadata = { alternates: { canonical: "/" } };

interface Batch {
  date: string;
  act: string;
  items: Array<{ code: CodeSummary; change: CodeChange }>;
}

/** Latest changes of all codes, grouped by date and amending act. */
function batches(lists: Array<{ code: CodeSummary; items: CodeChange[] }>): Batch[] {
  const map = new Map<string, Batch>();
  for (const { code, items } of lists) {
    for (const change of items) {
      const act = change.byAct?.heading ?? "";
      const k = `${change.effectiveDate}|${act}`;
      const b = map.get(k) ?? { date: change.effectiveDate, act, items: [] };
      b.items.push({ code, change });
      map.set(k, b);
    }
  }
  return [...map.values()].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
}

export default async function HomePage() {
  // Render on request, not at build time: the build must not need a running API (CI has none). API answers stay cached via fetch revalidate.
  await connection();
  const codes = (await getCodes()).items;
  const ready = codes.filter((c) => c.asOf);
  const recent = await Promise.all(ready.map(async (code) => ({ code, items: (await getCodeChanges(code.key, 1, 12)).items })));
  const latest = batches(recent);
  return (
    <div className="page">
      <section className="page-header home-hero">
        <h1>Codurile României la zi, cu fiecare modificare la vedere</h1>
        <p className="lead">
          Codul fiscal, Codul civil, Codul penal, Codul muncii, codurile de procedură și Normele Codului fiscal, în forma
          consolidată de pe legislatie.just.ro. La fiecare articol modificat vedeți versiunea veche și versiunea nouă, data de la care se aplică
          și actul care a făcut schimbarea.
        </p>
        <form action="/cautare" method="get" role="search" className="inline-search">
          <label htmlFor="home-q">Căutați în coduri</label>
          <div className="inline-search-row">
            <input id="home-q" name="q" type="search" placeholder="de ex. taxare inversă, microîntreprinderi, art. 331" autoComplete="off" />
            <button type="submit" className="button">
              Caută
            </button>
          </div>
        </form>
      </section>

      <ul className="code-cards" aria-label="Coduri">
        {codes.map((c) => (
          <li key={c.key} className="card code-card">
            <h2>
              <Link href={codePath(c.key)}>{c.commonName}</Link>
            </h2>
            <p className="muted">{c.citation}</p>
            {c.asOf ? (
              <>
                <p>
                  Formă consolidată la <strong>{formatDate(c.asOf)}</strong>
                </p>
                <p className="code-card-figures">
                  {formatNumber(c.articleCount ?? 0)} articole și anexe ·{" "}
                  <Link href={codeChangesPath(c.key)}>{formatNumber(c.changeCount ?? 0)} prevederi modificate</Link>
                </p>
              </>
            ) : (
              <p className="muted">Forma consolidată nu a fost încă preluată.</p>
            )}
          </li>
        ))}
      </ul>

      <section aria-labelledby="latest-h">
        <div className="section-heading">
          <h2 id="latest-h">Ultimele modificări</h2>
          <Link href="/zile">Tot ce a apărut în Monitorul Oficial, pe zile</Link>
        </div>
        {latest.length ? (
          <ol className="act-list">
            {latest.map((b) => (
              <li key={`${b.date}|${b.act}`} className="act-item">
                <div className="act-item-meta">
                  <span>se aplică de la {formatDate(b.date)}</span>
                  {b.act ? <span>{shortAct(b.act)}</span> : null}
                </div>
                <ul className="change-links">
                  {b.items.slice(0, 8).map(({ code, change }) => (
                    <li key={`${code.key}|${change.articleKey}|${change.provisionKey}`}>
                      <Link href={`${codeArticlePath(code.key, change.articleKey)}#${provisionAnchorId(change.provisionKey)}`}>{change.label}</Link>{" "}
                      <span className="muted">({code.commonName})</span>
                    </li>
                  ))}
                  {b.items.length > 8 ? <li className="muted">și încă {b.items.length - 8}</li> : null}
                </ul>
              </li>
            ))}
          </ol>
        ) : (
          <p className="empty">Nu există încă modificări preluate.</p>
        )}
      </section>

      <p className="fine">
        Formele consolidate nu sunt oficiale. Textul autentic este cel publicat în Monitorul Oficial; fiecare pagină trimite la sursă.
      </p>
    </div>
  );
}

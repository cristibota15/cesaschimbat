import type { Metadata } from "next";
import Link from "next/link";
import { getCodes, listActs, searchCodes } from "@/lib/api";
import { formatDate, plural } from "@/lib/format";
import { actReference } from "@/lib/labels";
import { actPath, codeArticlePath, firstParam } from "@/lib/urls";

export const metadata: Metadata = { title: "Căutare", robots: { index: false } };

type SP = Promise<Record<string, string | string[] | undefined>>;

/** Searches the articles of the fiscal codes, and the titles of acts that touch them. */
export default async function SearchPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const q = (firstParam(sp["q"]) ?? "").trim().slice(0, 200);
  const codeFilter = firstParam(sp["cod"]);
  const codes = (await getCodes()).items;
  const code = codes.find((c) => c.key === codeFilter);
  const [hits, acts] = q.length >= 2 ? await Promise.all([searchCodes(q, code?.key), listActs(new URLSearchParams({ q, pageSize: "10", sort: "published" }).toString())]) : [null, null];
  const nameOf = new Map(codes.map((c) => [c.key, c.commonName]));

  return (
    <div className="page">
      <header className="page-header">
        <h1>Căutare în codurile fiscale</h1>
        <form action="/cautare" method="get" role="search" className="inline-search">
          <label htmlFor="search-q">Cuvinte din text sau numărul articolului</label>
          <div className="inline-search-row">
            <input id="search-q" name="q" type="search" defaultValue={q} placeholder="de ex. taxare inversă, art. 331" autoComplete="off" />
            <select name="cod" defaultValue={code?.key ?? ""} aria-label="În ce cod">
              <option value="">Toate codurile</option>
              {codes.map((c) => (
                <option key={c.key} value={c.key}>
                  {c.commonName}
                </option>
              ))}
            </select>
            <button type="submit" className="button">
              Caută
            </button>
          </div>
        </form>
      </header>

      {!q ? (
        <p className="muted">Scrieți cel puțin două litere. Toate cuvintele trebuie să apară în articol; „art. 331” deschide direct articolul.</p>
      ) : (
        <>
          <section aria-labelledby="art-h">
            <h2 id="art-h">Articole {hits ? <span className="muted">({plural(hits.items.length, "rezultat", "rezultate")})</span> : null}</h2>
            {hits?.items.length ? (
              <ol className="act-list">
                {hits.items.map((h) => (
                  <li key={`${h.code}|${h.articleKey}`} className="act-item">
                    <div className="act-item-meta">
                      <span>{nameOf.get(h.code) ?? h.code}</span>
                      {h.divisions.length ? <span>{h.divisions[0]}</span> : null}
                      {h.lastChangedAt ? <span>modificat la {formatDate(h.lastChangedAt)}</span> : null}
                    </div>
                    <p className="act-item-title">
                      <Link href={codeArticlePath(h.code, h.articleKey)}>
                        {h.label}
                        {h.title ? `: ${h.title}` : ""}
                      </Link>
                    </p>
                    <p className="act-item-sub">{h.snippet}</p>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="empty">Niciun articol nu conține toate cuvintele căutate.</p>
            )}
          </section>
          {acts?.items.length ? (
            <section aria-labelledby="acts-h">
              <h2 id="acts-h">Acte care modifică sau aplică codurile</h2>
              <ol className="act-list">
                {acts.items.map((a) => (
                  <li key={a.id} className="act-item">
                    <div className="act-item-meta">
                      <span>{actReference(a)}</span>
                    </div>
                    <p className="act-item-title">
                      <Link href={actPath(a.slug)}>{a.title}</Link>
                    </p>
                  </li>
                ))}
              </ol>
            </section>
          ) : null}
        </>
      )}
    </div>
  );
}

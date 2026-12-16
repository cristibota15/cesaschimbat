import type { Metadata } from "next";
import Link from "next/link";
import { ChangeView } from "@/components/code/ChangeView";
import { ConsolidationNotice } from "@/components/code/ConsolidationNotice";
import { UnitView } from "@/components/code/UnitView";
import { JsonLd } from "@/components/JsonLd";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { getCodeArticle } from "@/lib/api";
import { formatDate, plural } from "@/lib/format";
import { articleDescription, articleLegislationLd, articleTitle, codeShortName } from "@/lib/seo";
import type { CodeChange } from "@/lib/types";
import { codeArticlePath, codePath, decodeParam } from "@/lib/urls";

type P = { params: Promise<{ key: string; article: string }> };

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const p = await params;
  const r = await getCodeArticle(decodeParam(p.key), decodeParam(p.article));
  return {
    title: articleTitle(r.code, r.article),
    description: articleDescription(r),
    alternates: { canonical: codeArticlePath(r.code.key, r.article.key) },
  };
}

export default async function CodeArticlePage({ params }: P) {
  const p = await params;
  const key = decodeParam(p.key);
  const r = await getCodeArticle(key, decodeParam(p.article));
  const { article, code } = r;
  const byKey = new Map<string, CodeChange>(r.changes.map((c) => [c.provisionKey, c]));
  return (
    <div className="page">
      <JsonLd data={articleLegislationLd(code, article, codeArticlePath(key, article.key), codePath(key))} />
      <Breadcrumbs items={[{ href: "/", label: "Acasă" }, { href: codePath(key), label: code.commonName }, { label: article.label }]} />
      <header className="page-header">
        {article.divisions.length ? <p className="act-ref">{article.divisions.join(" · ")}</p> : null}
        <h1>
          {article.label} <span className="article-title-code">din {codeShortName(code)}</span>
          {article.title ? <span className="article-title-sub">{article.title}</span> : null}
        </h1>
        <p className="lead">
          {code.commonName} ({code.citation}), forma consolidată la {formatDate(code.asOf)}.
          {article.lastChangedAt ? ` Ultima modificare a articolului se aplică de la ${formatDate(article.lastChangedAt)}.` : " Articolul nu a fost modificat din 2015."}
        </p>
      </header>

      <section aria-label="Textul articolului" className="code-article">
        <UnitView unit={article.body} changes={byKey} />
      </section>

      {r.changes.length ? (
        <section aria-labelledby="changes-h" className="amend-changes">
          <div className="section-heading">
            <h2 id="changes-h">Versiune veche vs nouă</h2>
            <span className="muted">{plural(r.changes.length, "prevedere modificată", "prevederi modificate")}</span>
          </div>
          <p className="fine">
            Pentru fiecare prevedere este arătată numai ultima modificare: cu roșu textul eliminat, cu verde textul adăugat.
          </p>
          {r.changes.map((c) => (
            <ChangeView key={c.provisionKey} c={c} codeKey={key} />
          ))}
        </section>
      ) : null}

      <nav className="article-nav" aria-label="Articole vecine">
        {r.prev ? (
          <Link href={codeArticlePath(key, r.prev.key)} rel="prev">
            ← {r.prev.label}
          </Link>
        ) : (
          <span />
        )}
        <Link href={codePath(key)}>Cuprins</Link>
        {r.next ? (
          <Link href={codeArticlePath(key, r.next.key)} rel="next">
            {r.next.label} →
          </Link>
        ) : (
          <span />
        )}
      </nav>
      <ConsolidationNotice code={code} />
    </div>
  );
}

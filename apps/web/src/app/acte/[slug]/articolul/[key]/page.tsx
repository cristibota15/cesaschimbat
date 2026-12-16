import { FEATURES } from "@/lib/features";
import type { Metadata } from "next";
import Link from "next/link";
import { KindBadge, ValidationBadge } from "@/components/Status";
import { ArticleTools } from "@/components/act/ArticleTools";
import { TextLines } from "@/components/reader/TextLines";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { getAct, getArticle } from "@/lib/api";
import { displayKey } from "@/lib/document";
import { formatDateTime } from "@/lib/format";
import { actReference } from "@/lib/labels";
import { actPath, articleInTextPath, articlePath, decodeParam } from "@/lib/urls";

type P = { params: Promise<{ slug: string; key: string }> };

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const p = await params;
  const a = await getArticle(decodeParam(p.slug), decodeParam(p.key));
  return {
    title: `Art. ${displayKey(a.articleKey)} · ${actReference(a.act)}`,
    description: a.content.slice(0, 200),
    alternates: { canonical: articlePath(a.act.slug, a.articleKey) },
    robots: a.act.isIndexable ? undefined : { index: false },
  };
}

export default async function ArticlePage({ params }: P) {
  const p = await params;
  const slug = decodeParam(p.slug);
  const key = decodeParam(p.key);
  const [a, act] = await Promise.all([getArticle(slug, key), getAct(slug)]);
  const toc = act.currentVersion?.tableOfContents ?? [];
  const i = toc.findIndex((t) => t.articleKey === a.articleKey);
  const prev = i > 0 ? toc[i - 1] : undefined;
  const next = i >= 0 && i < toc.length - 1 ? toc[i + 1] : undefined;
  return (
    <div className="page page-narrow article-page">
      <Breadcrumbs items={[{ href: "/", label: "Acasă" }, { href: actPath(slug), label: actReference(a.act) }, { label: `Art. ${displayKey(a.articleKey)}` }]} />
      <header className="act-header">
        <p className="act-ref">
          <Link href={actPath(slug)}>{actReference(a.act)}</Link>
        </p>
        <h1 className="act-title">{a.heading}</h1>
        <p className="muted">{a.act.title}</p>
        <div className="badges">
          <ValidationBadge status={a.act.validationStatus} />
          <KindBadge kind={a.version.kind} />
        </div>
        {a.act.lastVerifiedAt ? <p className="fine">Verificat cu sursa la {formatDateTime(a.act.lastVerifiedAt)}.</p> : null}
      </header>
      <div className="doc">
        <article className="art" id={`art-${a.articleKey}`}>
          <div className="art-head">
            <span className="art-tools">
              <button type="button" className="js-only" data-copy-article={a.articleKey}>
                Copiază legătura
              </button>
              {FEATURES.accounts ? (
                <button type="button" className="js-only" data-save-article={a.articleKey}>
                  Salvează
                </button>
              ) : null}
            </span>
          </div>
          {a.paragraphs?.length ? (
            a.paragraphs.map((para, n) =>
              para.label ? (
                <div className="para" key={n}>
                  <span className="para-n">{para.label}</span>
                  <p className="para-text">
                    <TextLines text={para.text} />
                  </p>
                </div>
              ) : (
                <p className="block-text" key={n}>
                  <TextLines text={para.text} />
                </p>
              ),
            )
          ) : (
            <p className="block-text">
              <TextLines text={a.content} />
            </p>
          )}
        </article>
      </div>
      <nav className="article-nav" aria-label="Articole vecine">
        {prev ? <Link href={articlePath(slug, prev.articleKey)}>← {prev.heading}</Link> : <span />}
        <Link href={articleInTextPath(slug, a.articleKey)}>În textul complet</Link>
        {next ? <Link href={articlePath(slug, next.articleKey)}>{next.heading} →</Link> : <span />}
      </nav>
      <ArticleTools actId={a.act.id} actSlug={slug} />
    </div>
  );
}

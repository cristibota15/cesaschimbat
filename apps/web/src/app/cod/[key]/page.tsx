import type { Metadata } from "next";
import Link from "next/link";
import { ConsolidationNotice } from "@/components/code/ConsolidationNotice";
import { JsonLd } from "@/components/JsonLd";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { getCode } from "@/lib/api";
import { formatDate, formatNumber } from "@/lib/format";
import { codeDescription, codeHeading, codeLegislationLd, codeTitle } from "@/lib/seo";
import type { CodeArticleBrief } from "@/lib/types";
import { codeArticlePath, codeChangesPath, codePath, decodeParam } from "@/lib/urls";

type P = { params: Promise<{ key: string }> };

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const code = await getCode(decodeParam((await params).key));
  return { title: codeTitle(code), description: codeDescription(code), alternates: { canonical: codePath(code.key) } };
}

interface Group {
  title: string;
  children: Group[];
  articles: CodeArticleBrief[];
}

/** Articles nested under their divisions (titlu > capitol > secțiune), in order. */
function groupByDivision(articles: CodeArticleBrief[]): Group {
  const root: Group = { title: "", children: [], articles: [] };
  for (const a of articles) {
    let g = root;
    for (const d of a.divisions) {
      let next = g.children[g.children.length - 1];
      if (!next || next.title !== d) {
        next = { title: d, children: [], articles: [] };
        g.children.push(next);
      }
      g = next;
    }
    g.articles.push(a);
  }
  return root;
}

function count(g: Group): number {
  return g.articles.length + g.children.reduce((n, c) => n + count(c), 0);
}

function ArticleLinks({ codeKey, articles }: { codeKey: string; articles: CodeArticleBrief[] }) {
  if (!articles.length) return null;
  return (
    <ul className="code-toc-articles">
      {articles.map((a) => (
        <li key={a.key}>
          <Link href={codeArticlePath(codeKey, a.key)}>
            <span className="toc-label">{a.label}</span>
            {a.title ? <span className="toc-title"> {a.title}</span> : null}
          </Link>
          {a.lastChangedAt ? <span className="toc-changed">modificat la {formatDate(a.lastChangedAt)}</span> : null}
        </li>
      ))}
    </ul>
  );
}

function GroupView({ codeKey, group, depth }: { codeKey: string; group: Group; depth: number }) {
  return (
    <>
      <ArticleLinks codeKey={codeKey} articles={group.articles} />
      {group.children.map((c, i) => (
        <details key={i} className={`code-toc-group depth-${depth}`} open={depth > 0}>
          <summary>
            {c.title} <span className="muted">({formatNumber(count(c))})</span>
          </summary>
          <GroupView codeKey={codeKey} group={c} depth={depth + 1} />
        </details>
      ))}
    </>
  );
}

export default async function CodePage({ params }: P) {
  const key = decodeParam((await params).key);
  const code = await getCode(key);
  const tree = groupByDivision(code.articles);
  return (
    <div className="page">
      <JsonLd data={codeLegislationLd(code, codePath(code.key))} />
      <Breadcrumbs items={[{ href: "/", label: "Acasă" }, { label: code.commonName }]} />
      <header className="page-header">
        <h1>{codeHeading(code)}</h1>
        <p className="lead">
          {code.title} {code.subtitle}
        </p>
        <ul className="figures" aria-label="Despre forma consolidată">
          <li>
            <strong>{formatDate(code.asOf)}</strong>
            <span>forma consolidată</span>
          </li>
          <li>
            <strong>{formatNumber(code.articleCount ?? 0)}</strong>
            <span>articole și anexe</span>
          </li>
          <li>
            <strong>{formatNumber(code.changeCount ?? 0)}</strong>
            <span>
              <Link href={codeChangesPath(key)}>prevederi modificate din 2015</Link>
            </span>
          </li>
        </ul>
      </header>
      <ConsolidationNotice code={code} />
      <section aria-labelledby="toc-h" className="code-toc">
        <h2 id="toc-h">Cuprins</h2>
        <GroupView codeKey={key} group={tree} depth={0} />
      </section>
      <p className="fine">
        Adresa permanentă: <Link href={codePath(key)}>{codePath(key)}</Link>
      </p>
    </div>
  );
}

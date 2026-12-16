import { articleRange, displayKey, type TocModel, type TocNode } from "@/lib/document";
import { articleFragment } from "@/lib/urls";

/** Table of contents. Links point at the reading page that holds each heading. */
export function Toc({ toc, pageHref, currentPage }: { toc: TocModel; pageHref: (page: number) => string; currentPage: number }) {
  const link = (page: number, fragment: string) => (page === currentPage ? fragment : `${pageHref(page)}${fragment}`);
  const node = (n: TocNode) => (
    <li key={n.division.id}>
      <a href={link(n.page, `#${n.division.id}`)}>
        {n.division.label ? <span className="toc-label">{n.division.label}</span> : null} {n.division.title}
      </a>
      {n.firstArticle ? <span className="toc-range"> {articleRange(n.firstArticle, n.lastArticle)}</span> : null}
      {n.children.length ? <ol>{n.children.map(node)}</ol> : null}
    </li>
  );
  if (!toc.tree.length && !toc.looseArticles.length && !toc.annexes.length) return null;
  return (
    <nav className="toc" aria-label="Cuprins">
      {toc.tree.length ? <ol>{toc.tree.map(node)}</ol> : null}
      {toc.looseArticles.length ? (
        <div className="toc-articles">
          {toc.looseArticles.map((a) => (
            <a key={a.key} href={link(a.page, articleFragment(a.key))}>
              {displayKey(a.key)}
            </a>
          ))}
        </div>
      ) : null}
      {toc.annexes.length ? (
        <ol>
          {toc.annexes.map((a) => (
            <li key={a.id}>
              <a href={link(a.page, `#${a.id}`)}>{a.label}</a>
            </li>
          ))}
        </ol>
      ) : null}
    </nav>
  );
}

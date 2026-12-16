import { notFound } from "next/navigation";
import { DocumentText } from "@/components/reader/DocumentText";
import { buildToc, paginate, toReaderBlocks } from "@/lib/document";
import { getDocument } from "@/lib/api";
import { plural } from "@/lib/format";
import type { DocumentResponse } from "@/lib/types";
import { ArticleTools } from "./ArticleTools";
import { Toc } from "./Toc";
import { Pagination } from "@/components/ui/Pagination";

/** The act text, split into pages for very long acts, with its table of contents. */
export async function ActReader({
  slug,
  version,
  page,
  pageHref,
  current,
}: {
  slug: string;
  version?: number;
  page: number;
  pageHref: (n: number) => string;
  /** Article tools are offered only for the current text. */
  current: boolean;
}) {
  const doc: DocumentResponse = await getDocument(slug, version);
  const blocks = toReaderBlocks(doc.blocks);
  const pages = paginate(blocks);
  if (page > pages.length) notFound();
  const p = pages[page - 1]!;
  const toc = buildToc(blocks, pages);
  const shown = blocks.slice(p.start, p.end);
  return (
    <div className="act-layout">
      <aside className="act-toc">
        <details className="toc-details">
          <summary>Cuprins{toc.articleCount ? ` · ${plural(toc.articleCount, "articol", "articole")}` : ""}</summary>
          <div className="toc-body">
            <Toc toc={toc} pageHref={pageHref} currentPage={page} />
          </div>
        </details>
      </aside>
      <div>
        {pages.length > 1 ? (
          <div className="doc-pages">
            <p className="doc-pages-current">
              <strong>
                Pagina {page} din {pages.length}
              </strong>
              {p.label ? ` · ${p.label}` : ""}
            </p>
            <Pagination page={page} totalPages={pages.length} href={pageHref} label="Paginile textului" />
          </div>
        ) : null}
        {shown.length ? <DocumentText blocks={shown} allBlocks={blocks} actSlug={slug} tools={current} /> : <p className="empty">Sursa nu conține text pentru această versiune.</p>}
        {doc.unplacedArticles.length ? (
          <p className="unplaced fine">Articole care nu au putut fi așezate în structura textului: {doc.unplacedArticles.join(", ")}.</p>
        ) : null}
        {pages.length > 1 ? (
          <div className="doc-pages doc-pages-bottom">
            <Pagination page={page} totalPages={pages.length} href={pageHref} label="Paginile textului (jos)" />
          </div>
        ) : null}
        {current ? <ArticleTools actId={doc.act.id} actSlug={slug} /> : null}
      </div>
    </div>
  );
}

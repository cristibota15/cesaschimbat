import type { Metadata } from "next";
import { ChangeView } from "@/components/code/ChangeView";
import { ConsolidationNotice } from "@/components/code/ConsolidationNotice";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { Pagination } from "@/components/ui/Pagination";
import { getCodeChanges } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import { codeChangesDescription, codeChangesTitle } from "@/lib/seo";
import { codeChangesPath, codePath, decodeParam } from "@/lib/urls";

type P = { params: Promise<{ key: string }>; searchParams: Promise<{ pagina?: string }> };

const PER_PAGE = 30;

export async function generateMetadata({ params, searchParams }: P): Promise<Metadata> {
  const r = await getCodeChanges(decodeParam((await params).key), 1, 1);
  const page = Math.max(1, Math.min(1000, Number((await searchParams).pagina) || 1));
  return {
    title: codeChangesTitle(r.code, page),
    description: codeChangesDescription(r.code, r.total),
    alternates: { canonical: codeChangesPath(r.code.key, page) },
  };
}

export default async function CodeChangesPage({ params, searchParams }: P) {
  const key = decodeParam((await params).key);
  const page = Math.max(1, Math.min(1000, Number((await searchParams).pagina) || 1));
  const r = await getCodeChanges(key, page, PER_PAGE);
  const totalPages = Math.ceil(r.total / PER_PAGE);
  return (
    <div className="page">
      <Breadcrumbs items={[{ href: "/", label: "Acasă" }, { href: codePath(key), label: r.code.commonName }, { label: "Modificări" }]} />
      <header className="page-header">
        <h1>Modificările din {r.code.commonName}</h1>
        <p className="lead">
          {formatNumber(r.total)} prevederi modificate, introduse sau abrogate din 2015, cele mai noi primele. Pentru fiecare prevedere este
          arătată ultima modificare.
        </p>
      </header>
      <ConsolidationNotice code={r.code} />
      <section className="amend-changes" aria-label="Modificări">
        {r.items.map((c) => (
          <ChangeView key={`${c.articleKey}|${c.provisionKey}`} c={c} codeKey={key} showArticleLink />
        ))}
      </section>
      <Pagination page={page} totalPages={totalPages} href={(n) => codeChangesPath(key, n)} />
    </div>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { KindBadge } from "@/components/Status";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { getCompare } from "@/lib/api";
import { formatDateTime, plural } from "@/lib/format";
import { actReference } from "@/lib/labels";
import type { CompareChunk } from "@/lib/types";
import { actPath, decodeParam, firstParam, versionPath, versionsPath } from "@/lib/urls";

type P = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

function n(v: string | undefined): number {
  if (!v || !/^\d{1,5}$/.test(v) || Number(v) < 1) notFound();
  return Number(v);
}

export const metadata: Metadata = { title: "Comparare versiuni", robots: { index: false } };

function Chunk({ c }: { c: CompareChunk }) {
  switch (c.type) {
    case "same":
      return (
        <div className="chunk chunk-same">
          <p className="chunk-text">{c.text}</p>
        </div>
      );
    case "skip":
      return <div className="chunk chunk-skip">… {plural(c.blocks, "paragraf neschimbat", "paragrafe neschimbate")} …</div>;
    case "added":
      return (
        <div className="chunk chunk-added">
          <span className="chunk-label">Adăugat</span>
          <p className="chunk-text">{c.text}</p>
        </div>
      );
    case "removed":
      return (
        <div className="chunk chunk-removed">
          <span className="chunk-label">Eliminat</span>
          <p className="chunk-text">{c.text}</p>
        </div>
      );
    case "changed":
      return (
        <div className="chunk chunk-changed">
          <span className="chunk-label">Modificat</span>
          <p className="chunk-text">
            {c.parts.map((p, i) =>
              p.type === "added" ? (
                <ins key={i} className="diff">
                  {p.text}
                </ins>
              ) : p.type === "removed" ? (
                <del key={i} className="diff">
                  {p.text}
                </del>
              ) : (
                <span key={i}>{p.text}</span>
              ),
            )}
          </p>
        </div>
      );
  }
}

export default async function ComparePage({ params, searchParams }: P) {
  const slug = decodeParam((await params).slug);
  const sp = await searchParams;
  const from = n(firstParam(sp["de"]));
  const to = n(firstParam(sp["la"]));
  const c = await getCompare(slug, from, to);
  return (
    <div className="page">
      <Breadcrumbs items={[{ href: "/", label: "Acasă" }, { href: actPath(slug), label: actReference(c.act) }, { href: versionsPath(slug), label: "Versiuni" }, { label: "Comparare" }]} />
      <header className="page-header">
        <h1>
          Versiunea {c.from.sequence} comparată cu versiunea {c.to.sequence}
        </h1>
        <p className="lead">{c.act.title}</p>
        <dl className="facts">
          <dt>
            <Link href={versionPath(slug, c.from.sequence)}>Versiunea {c.from.sequence}</Link>
          </dt>
          <dd>
            <KindBadge kind={c.from.kind} compact /> înregistrată {formatDateTime(c.from.fetchedAt)}
          </dd>
          <dt>
            <Link href={versionPath(slug, c.to.sequence)}>Versiunea {c.to.sequence}</Link>
          </dt>
          <dd>
            <KindBadge kind={c.to.kind} compact /> înregistrată {formatDateTime(c.to.fetchedAt)}
          </dd>
        </dl>
      </header>
      {c.identical ? (
        <p className="notice notice-info">Cele două versiuni au text identic.</p>
      ) : (
        <>
          <p className="compare-legend">
            {plural(c.stats.changed, "paragraf modificat", "paragrafe modificate")}, {plural(c.stats.added, "adăugat", "adăugate")}, {plural(c.stats.removed, "eliminat", "eliminate")}.{" "}
            <ins className="diff">Text adăugat</ins> · <del className="diff">text eliminat</del>
          </p>
          <div className="compare">
            {c.chunks.map((ch, i) => (
              <Chunk key={i} c={ch} />
            ))}
          </div>
        </>
      )}
      <p className="fine">Compararea arată diferențele dintre textele stocate. Nu indică ce act a produs modificarea.</p>
    </div>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ActReader } from "@/components/act/ActReader";
import { KindBadge, ValidationBadge } from "@/components/Status";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { getAct, getDocument } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";
import { actReference } from "@/lib/labels";
import { actPath, comparePath, decodeParam, pageParam, versionPath, versionsPath } from "@/lib/urls";

type P = { params: Promise<{ slug: string; sequence: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

function seq(raw: string): number {
  if (!/^\d{1,5}$/.test(raw) || Number(raw) < 1) notFound();
  return Number(raw);
}

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const p = await params;
  const act = await getAct(decodeParam(p.slug));
  return { title: `Versiunea ${seq(p.sequence)} · ${actReference(act)}`, robots: { index: false } };
}

export default async function VersionPage({ params, searchParams }: P) {
  const p = await params;
  const slug = decodeParam(p.slug);
  const sequence = seq(p.sequence);
  const page = pageParam((await searchParams)["pagina"]);
  const [act, doc] = await Promise.all([getAct(slug), getDocument(slug, sequence)]);
  const v = doc.version;
  return (
    <div className="page">
      <Breadcrumbs
        items={[{ href: "/", label: "Acasă" }, { href: actPath(slug), label: actReference(act) }, { href: versionsPath(slug), label: "Versiuni" }, { label: `Versiunea ${sequence}` }]}
      />
      <div className={v.isCurrent ? "notice notice-info" : "history-banner"} role="note">
        <p>
          <strong>{v.isCurrent ? "Aceasta este versiunea afișată în prezent." : `Citiți versiunea ${sequence}, care nu este cea afișată în prezent.`}</strong>
        </p>
        <p>
          Înregistrată {formatDateTime(v.fetchedAt)}
          {v.validFrom ? `, aplicabilă din ${formatDate(v.validFrom)}` : ""}
          {v.supersededAt ? `, înlocuită ${formatDateTime(v.supersededAt)}` : ""}.
        </p>
        {v.correctionReason ? <p>Motivul corecturii: {v.correctionReason}</p> : null}
        <p className="badges">
          <KindBadge kind={v.kind} />
          <ValidationBadge status={v.validationStatus} />
          {sequence > 1 ? <Link href={comparePath(slug, sequence - 1, sequence)}>Compară cu versiunea {sequence - 1}</Link> : null}{" "}
          <Link href={actPath(slug)}>Textul afișat acum</Link>
        </p>
      </div>
      <h1 className="act-title">{v.title}</h1>
      <ActReader slug={slug} version={sequence} page={page} pageHref={(n) => versionPath(slug, sequence, n)} current={false} />
    </div>
  );
}

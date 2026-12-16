import type { Metadata } from "next";
import { ActHeader } from "@/components/act/ActHeader";
import { ActReader } from "@/components/act/ActReader";
import { Related } from "@/components/act/Related";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { getAct } from "@/lib/api";
import { ACT_TYPES, actReference } from "@/lib/labels";
import { actPagePath, actPath } from "@/lib/urls";

export async function actMetadata(slug: string, page = 1): Promise<Metadata> {
  const act = await getAct(slug);
  return {
    title: `${actReference(act)}${page > 1 ? ` (pagina ${page})` : ""}`,
    description: act.title.slice(0, 200),
    alternates: { canonical: actPagePath(act.slug, page) },
    robots: act.isIndexable ? undefined : { index: false },
  };
}

export async function ActPage({ slug, page }: { slug: string; page: number }) {
  const act = await getAct(slug);
  return (
    <div className="page">
      <Breadcrumbs items={[{ href: "/", label: "Acasă" }, { href: `/acte?tip=${act.actType}`, label: ACT_TYPES[act.actType]?.plural ?? "Acte" }, { label: actReference(act) }]} />
      <ActHeader act={act} />
      {act.currentVersion ? (
        <ActReader slug={act.slug} page={page} pageHref={(n) => actPagePath(act.slug, n)} current />
      ) : (
        <p className="empty">Pentru acest act nu există încă un text afișabil.</p>
      )}
      {page === 1 ? <Related slug={act.slug} /> : null}
      <p className="fine">
        Adresa permanentă: <a href={actPath(act.slug)}>{actPath(act.slug)}</a>
      </p>
    </div>
  );
}

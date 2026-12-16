import type { Metadata } from "next";
import Link from "next/link";
import { KindBadge, ValidationBadge } from "@/components/Status";
import { Breadcrumbs } from "@/components/ui/Breadcrumbs";
import { getAct, getVersions } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";
import { actReference } from "@/lib/labels";
import { actPath, comparePath, decodeParam, versionPath } from "@/lib/urls";

type P = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const act = await getAct(decodeParam((await params).slug));
  return { title: `Versiuni · ${actReference(act)}`, robots: { index: false } };
}

export default async function VersionsPage({ params }: P) {
  const slug = decodeParam((await params).slug);
  const [act, versions] = await Promise.all([getAct(slug), getVersions(slug)]);
  const items = [...versions.items].sort((a, b) => b.sequence - a.sequence);
  return (
    <div className="page">
      <Breadcrumbs items={[{ href: "/", label: "Acasă" }, { href: actPath(slug), label: actReference(act) }, { label: "Versiuni" }]} />
      <header className="page-header">
        <h1>Versiunile stocate ale textului</h1>
        <p className="lead">
          Fiecare text primit de la sursă este păstrat neschimbat. Versiunea marcată „afișată” este cea pe care o vedeți pe pagina actului.
          Corecturile făcute de editori sunt versiuni separate, marcate ca atare.
        </p>
      </header>
      <div className="table-wrap">
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Nr.</th>
              <th scope="col">Formă</th>
              <th scope="col">Stare</th>
              <th scope="col">Înregistrat</th>
              <th scope="col">Aplicabil din</th>
              <th scope="col">Acțiuni</th>
            </tr>
          </thead>
          <tbody>
            {items.map((v) => {
              const isCurrent = versions.currentVersionId !== null && !v.supersededAt && act.currentVersion?.sequence === v.sequence;
              return (
                <tr key={v.sequence}>
                  <td>
                    {v.sequence}
                    {isCurrent ? <strong> · afișată</strong> : null}
                  </td>
                  <td>
                    <KindBadge kind={v.kind} compact />
                  </td>
                  <td>
                    <ValidationBadge status={v.validationStatus} compact />
                  </td>
                  <td>{formatDateTime(v.fetchedAt)}</td>
                  <td>{formatDate(v.validFrom) ?? "—"}</td>
                  <td>
                    <Link href={isCurrent ? actPath(slug) : versionPath(slug, v.sequence)}>Citește</Link>
                    {v.sequence > 1 ? (
                      <>
                        {" · "}
                        <Link href={comparePath(slug, v.sequence - 1, v.sequence)}>Compară cu {v.sequence - 1}</Link>
                      </>
                    ) : null}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

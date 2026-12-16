import type { Metadata } from "next";
import Link from "next/link";
import { KindBadge, ValidationBadge } from "@/components/Status";
import { getChanges } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";
import { actReference } from "@/lib/labels";
import { actPath, comparePath, versionPath } from "@/lib/urls";
import { connection } from "next/server";

export const metadata: Metadata = { title: "Texte adăugate recent", alternates: { canonical: "/modificari" } };

export default async function ChangesPage() {
  // Render on request, not at build time: the build must not need a running API (CI has none). API answers stay cached via fetch revalidate.
  await connection();
  const { items } = await getChanges(100);
  return (
    <div className="page">
      <header className="page-header">
        <h1>Texte adăugate recent</h1>
        <p className="lead">
          Fiecare text nou primit de la sursă, în ordinea în care l-am înregistrat. Un text nou nu înseamnă neapărat că actul a fost modificat:
          poate fi prima preluare sau o republicare.
        </p>
      </header>
      {items.length ? (
        <ol className="act-list">
          {items.map((c) => (
            <li key={`${c.act.id}-${c.sequence}`} className="act-item">
              <div className="act-item-meta">
                <span>{actReference(c.act)}</span>
                <span>înregistrat {formatDateTime(c.storedAt)}</span>
                {c.validFrom ? <span>aplicabil din {formatDate(c.validFrom)}</span> : null}
              </div>
              <h2 className="act-item-title">
                <Link href={c.isCurrent ? actPath(c.act.slug) : versionPath(c.act.slug, c.sequence)}>{c.act.title}</Link>
              </h2>
              <div className="badges">
                <KindBadge kind={c.kind} compact />
                <ValidationBadge status={c.validationStatus} compact />
                {c.sequence > 1 ? (
                  <Link href={comparePath(c.act.slug, c.sequence - 1, c.sequence)}>Compară cu versiunea {c.sequence - 1}</Link>
                ) : (
                  <span className="muted">Prima versiune</span>
                )}
              </div>
            </li>
          ))}
        </ol>
      ) : (
        <p className="empty">Nu există încă texte.</p>
      )}
    </div>
  );
}

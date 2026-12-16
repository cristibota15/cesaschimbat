import type { Metadata } from "next";
import Link from "next/link";
import { getStats } from "@/lib/api";
import { plural } from "@/lib/format";
import { ACT_TYPES } from "@/lib/labels";
import { connection } from "next/server";

export const metadata: Metadata = { title: "Categorii", alternates: { canonical: "/categorii" } };

export default async function CategoriesPage() {
  // Render on request, not at build time: the build must not need a running API (CI has none). API answers stay cached via fetch revalidate.
  await connection();
  const stats = await getStats();
  return (
    <div className="page page-narrow">
      <header className="page-header">
        <h1>Categorii de acte</h1>
        <p className="lead">Actele din baza de date, grupate după tipul lor. Lista acoperă doar actele preluate până acum, nu întreaga legislație.</p>
      </header>
      <ul className="link-list">
        {stats.byType.map((t) => (
          <li key={t.actType}>
            <Link href={`/acte?tip=${t.actType}`}>{ACT_TYPES[t.actType]?.plural ?? t.actType}</Link> <span className="muted">{plural(t.count, "act", "acte")}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

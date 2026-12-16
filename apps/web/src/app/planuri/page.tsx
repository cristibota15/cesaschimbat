import { FEATURES } from "@/lib/features";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { apiFetch } from "@/lib/api";
import { formatNumber } from "@/lib/format";
import type { Plan } from "@/lib/types";
import { connection } from "next/server";

export const metadata: Metadata = { title: "Gratuit pentru toți" };

export default async function FreePage() {
  // Render on request, not at build time: the build must not need a running API (CI has none). API answers stay cached via fetch revalidate.
  await connection();
  if (!FEATURES.accounts) notFound();
  const r = await apiFetch<{ plans: Plan[]; billingEnabled: boolean }>("/v1/plans");
  const plan = r.ok ? r.data.plans[0] : undefined;
  return (
    <div className="page page-narrow">
      <header className="page-header">
        <h1>Gratuit pentru toți</h1>
        <p className="lead">Nu există abonamente și nu se plătește nimic. Pentru acte favorite și notificări aveți nevoie doar de un cont.</p>
      </header>
      {plan ? (
        <section className="card" aria-labelledby="inclus-h">
          <h2 id="inclus-h">Ce include</h2>
          <ul>
            {plan.features.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <h3>Limite de utilizare</h3>
          <p className="muted">Limitele protejează serviciul de abuz. Întrebările către asistent sunt limitate pentru că fiecare are un cost.</p>
          <dl className="facts">
            <dt>Întrebări către asistent pe zi</dt>
            <dd>{plan.limits.assistantQuestionsPerDay}</dd>
            <dt>Acte și articole salvate</dt>
            <dd>{formatNumber(plan.limits.bookmarks)}</dd>
            <dt>Acte favorite</dt>
            <dd>{formatNumber(plan.limits.alerts)}</dd>
          </dl>
        </section>
      ) : (
        <p className="notice notice-warn">Limitele nu pot fi afișate momentan.</p>
      )}
      <p>
        <Link href="/autentificare" className="button">
          Creați un cont
        </Link>
      </p>
    </div>
  );
}

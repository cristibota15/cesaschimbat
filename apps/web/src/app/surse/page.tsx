import type { Metadata } from "next";
import { getStats } from "@/lib/api";
import { formatDateTime, formatNumber } from "@/lib/format";
import { VALIDATION_STATUS, VERSION_KIND } from "@/lib/labels";
import type { ValidationStatus, VersionKind } from "@/lib/types";
import { connection } from "next/server";

export const metadata: Metadata = { title: "Surse și verificare", alternates: { canonical: "/surse" } };

const AVAILABILITY: Record<string, string> = { AVAILABLE: "disponibilă", DEGRADED: "funcționează parțial", UNAVAILABLE: "indisponibilă", UNKNOWN: "necunoscută" };

export default async function SourcesPage() {
  // Render on request, not at build time: the build must not need a running API (CI has none). API answers stay cached via fetch revalidate.
  await connection();
  const stats = await getStats();
  return (
    <div className="page page-narrow prose">
      <h1>Surse și verificare</h1>
      <p className="lead">De unde provin textele, ce verificăm și ce nu putem garanta.</p>

      <h2>Sursele</h2>
      <ul>
        {stats.sources.map((s) => (
          <li key={s.code}>
            <a href={s.baseUrl} rel="external noopener">
              {s.name}
            </a>{" "}
            — sursă {AVAILABILITY[s.availability] ?? s.availability}
            {s.availabilityCheckedAt ? `, verificată la ${formatDateTime(s.availabilityCheckedAt)}` : ""}
          </li>
        ))}
      </ul>
      <p>
        Actele sunt preluate prin serviciul web al Portalului Legislativ, iar formele consolidate ale codurilor, din paginile publice ale
        portalului, în ritm redus. Fiecare răspuns al sursei este păstrat neschimbat, iar textul afișat poate fi urmărit până la răspunsul din care provine.
      </p>

      <h2>Ce formă a textului citiți</h2>
      <p>
        Portalul furnizează textele așa cum au fost publicate în Monitorul Oficial (forma inițială sau republicarea). Nu aplicăm noi modificările
        ulterioare asupra textului. Pe pagina fiecărui act este indicată forma textului:
      </p>
      <dl className="facts">
        {(Object.keys(VERSION_KIND) as VersionKind[]).map((k) => (
          <div key={k} style={{ display: "contents" }}>
            <dt>{VERSION_KIND[k].label}</dt>
            <dd>{VERSION_KIND[k].explanation}</dd>
          </div>
        ))}
      </dl>

      <h2>Starea verificării</h2>
      <dl className="facts">
        {(Object.keys(VALIDATION_STATUS) as ValidationStatus[]).map((k) => (
          <div key={k} style={{ display: "contents" }}>
            <dt>
              {VALIDATION_STATUS[k].label} ({formatNumber(stats.byValidationStatus[k] ?? 0)})
            </dt>
            <dd>{VALIDATION_STATUS[k].explanation}</dd>
          </div>
        ))}
      </dl>

      <h2>Legături între acte</h2>
      <p>
        Unele legături („modifică”, „aprobă”, „pune în aplicare”) sunt deduse automat din titlurile actelor. Ele sunt marcate „dedus din titlu” și
        sunt indicii, nu informații oficiale. Nu modifică niciodată textul afișat.
      </p>

      <h2>Ce nu garantăm</h2>
      <ul>
        <li>Nu stabilim dacă un act este în vigoare, abrogat sau suspendat.</li>
        <li>Baza de date nu conține întreaga legislație, ci actele preluate până acum ({formatNumber(stats.acts)}).</li>
        <li>Textul autentic este cel publicat în Monitorul Oficial al României.</li>
      </ul>
    </div>
  );
}

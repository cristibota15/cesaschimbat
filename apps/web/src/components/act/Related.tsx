import Link from "next/link";
import { apiFetch } from "@/lib/api";
import { actReference } from "@/lib/labels";
import type { RelatedActRef, RelatedResponse } from "@/lib/types";
import { actPath } from "@/lib/urls";

const KIND: Record<string, { out: string; in: string }> = {
  AMENDS: { out: "Modifică", in: "Modificat de" },
  REPEALS: { out: "Abrogă", in: "Abrogat de" },
  APPROVES: { out: "Aprobă", in: "Aprobat de" },
  IMPLEMENTS: { out: "Pune în aplicare", in: "Pus în aplicare de" },
  CORRECTS: { out: "Rectifică", in: "Rectificat de" },
  REFERENCES: { out: "Menționează", in: "Menționat în" },
  TRANSPOSES: { out: "Transpune", in: "Transpus de" },
  REPUBLISHES: { out: "Republică", in: "Republicat de" },
};

const REASON: Record<string, string> = {
  same_number: "același număr și an",
  enacting_law: "legea prin care a fost adoptat codul",
  code_record: "textul codului, înregistrat separat",
  identical_text: "text identic",
};

function ActLink({ a }: { a: RelatedActRef }) {
  return (
    <Link href={actPath(a.slug)} title={a.title}>
      {actReference(a)}
    </Link>
  );
}

/** Links read from titles are hints, labelled as such; nothing here changes the text shown. */
export async function Related({ slug }: { slug: string }) {
  const r = await apiFetch<RelatedResponse>(`/v1/acts/${encodeURIComponent(slug)}/related`).catch(() => null);
  if (!r?.ok) return null;
  const { outgoing, incoming, sameAct } = r.data;
  if (!outgoing.length && !incoming.length && !sameAct.length) return null;
  const hint = (detectedBy: string) => (detectedBy === "TEXT_PARSER" ? <span className="muted"> (dedus din titlu)</span> : null);
  return (
    <section aria-labelledby="related-h" className="card">
      <h2 id="related-h">Acte legate</h2>
      <p className="fine">Legăturile deduse din titluri sunt indicii automate, nu informații oficiale. Verificați actul indicat.</p>
      <ul className="link-list">
        {outgoing.map((o) => (
          <li key={o.id}>
            {KIND[o.kind]?.out ?? o.kind}: {o.toAct ? <ActLink a={o.toAct} /> : o.candidates.length ? o.candidates.map((c, i) => <span key={c.id}>{i ? ", " : ""}<ActLink a={c} /></span>) : <span>{o.referenceText} <span className="muted">(nu este în baza de date)</span></span>}
            {hint(o.detectedBy)}
          </li>
        ))}
        {incoming.map((i) => (
          <li key={i.id}>
            {KIND[i.kind]?.in ?? i.kind}: <ActLink a={i.fromAct} />
            {hint(i.detectedBy)}
          </li>
        ))}
        {sameAct.map((s) => (
          <li key={s.id}>
            Alt document al aceluiași act: <ActLink a={s} /> <span className="muted">({s.reasons.map((x) => REASON[x] ?? x).join(", ")})</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

import type { Metadata } from "next";
import Link from "next/link";
import { SITE_NAME } from "@/lib/site";

export const metadata: Metadata = { title: "Despre" };

export default function AboutPage() {
  return (
    <div className="page page-narrow prose">
      <h1>Despre {SITE_NAME}</h1>
      <p className="lead">Un loc în care textele legislative se citesc împreună cu proveniența lor.</p>
      <p>
        {SITE_NAME} preia actele normative din Portalul Legislativ al Ministerului Justiției și le afișează cu informațiile de care aveți nevoie
        pentru a le folosi corect: ce formă a textului citiți, de unde provine, când a fost verificat și ce probleme au semnalat verificările
        automate.
      </p>
      <p>
        Fiecare text primit este păstrat. Când sursa furnizează un text nou, versiunea anterioară rămâne disponibilă și cele două pot fi comparate.
        Corecturile făcute de editori sunt versiuni separate, cu motivul corecturii, și nu sunt prezentate ca text oficial.
      </p>
      <p>
        Asistentul răspunde numai pe baza articolelor din baza de date și fiecare citat este verificat automat cu textul stocat înainte de a fi
        afișat. Detalii despre surse și verificări: <Link href="/surse">Surse și verificare</Link>.
      </p>
    </div>
  );
}

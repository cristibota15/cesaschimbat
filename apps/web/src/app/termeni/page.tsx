import type { Metadata } from "next";
import { SITE_DOMAIN } from "@/lib/site";

export const metadata: Metadata = { title: "Termeni de utilizare", alternates: { canonical: "/termeni" } };

export default function TermsPage() {
  return (
    <div className="page page-narrow prose">
      <h1>Termeni de utilizare</h1>
      <p className="notice notice-warn">
        Text provizoriu, de revizuit de un jurist înainte de lansarea publică. Nu reprezintă încă termenii contractuali ai serviciului.
      </p>
      <h2>Natura informațiilor</h2>
      <p>
        {SITE_DOMAIN} afișează texte preluate din surse publice. Textul autentic al unui act normativ este cel publicat în Monitorul Oficial al
        României. Informațiile nu constituie consultanță juridică.
      </p>
      <h2>Asistentul</h2>
      <p>
        Răspunsurile asistentului sunt generate automat pe baza articolelor din baza de date și pot fi incomplete sau greșite. Verificați
        articolele citate înainte de a vă baza pe un răspuns.
      </p>
      <h2>Contul</h2>
      <p>Puteți descărca datele contului și îl puteți șterge oricând din pagina Contul meu.</p>
    </div>
  );
}

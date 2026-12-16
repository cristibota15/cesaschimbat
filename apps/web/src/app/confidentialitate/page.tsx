import type { Metadata } from "next";

export const metadata: Metadata = { title: "Confidențialitate", alternates: { canonical: "/confidentialitate" } };

export default function PrivacyPage() {
  return (
    <div className="page page-narrow prose">
      <h1>Confidențialitate</h1>
      <p className="notice notice-warn">Text provizoriu, de revizuit înainte de lansarea publică (inclusiv operatorul de date și temeiurile juridice).</p>
      <h2>Ce date păstrăm</h2>
      <ul>
        <li>Adresa de e-mail și, opțional, numele.</li>
        <li>Actele și articolele salvate, actele favorite, setarea pentru e-mailuri și notificările.</li>
        <li>Întrebările adresate asistentului și răspunsurile, pentru a vi le arăta și pentru verificarea calității.</li>
        <li>Sesiunile de autentificare (data, browserul raportat), pentru securitatea contului.</li>
      </ul>
      <h2>E-mailuri</h2>
      <p>
        Folosim adresa de e-mail pentru linkurile de autentificare și, dacă nu ați dezactivat această opțiune, pentru un rezumat al notificărilor
        despre actele favorite. Puteți opri aceste e-mailuri din Contul meu sau din linkul de dezabonare aflat în fiecare mesaj.
      </p>
      <h2>Asistentul</h2>
      <p>
        Întrebarea și articolele găsite sunt trimise furnizorului modelului de limbaj (Anthropic) pentru generarea răspunsului. Nu introduceți date
        personale în întrebări.
      </p>
      <h2>Cookie-uri</h2>
      <p>Folosim un cookie de sesiune necesar autentificării și un marcaj care indică faptul că sunteți autentificat. Nu folosim cookie-uri de publicitate sau de urmărire.</p>
      <h2>Drepturile dvs.</h2>
      <p>Din pagina Contul meu puteți descărca toate datele contului și puteți șterge contul. Ștergerea elimină datele personale enumerate mai sus.</p>
    </div>
  );
}

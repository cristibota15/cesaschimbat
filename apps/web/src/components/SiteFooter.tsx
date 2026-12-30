import Link from "next/link";
import { SITE_DOMAIN, SOURCE_PORTAL } from "@/lib/site";
import { codePath } from "@/lib/urls";
import type { CodeMenuGroup } from "./CodesMenu";

export function SiteFooter({ codes }: { codes: CodeMenuGroup[] }) {
  return (
    <footer className="site-footer">
      <div className="site-footer-inner">
        <section className="footer-notice" aria-labelledby="footer-notice-title">
          <h2 id="footer-notice-title" className="footer-heading">
            Important
          </h2>
          <p>
            Textele au caracter informativ. Textul autentic al unui act normativ este cel publicat în Monitorul Oficial al României. Formele consolidate nu sunt oficiale și nu pot
            fi citate în documente oficiale. {SITE_DOMAIN} nu stabilește dacă un act este în vigoare și nu oferă consultanță juridică.
          </p>
          <p>
            Textele provin din{" "}
            <a href={SOURCE_PORTAL.url} rel="external noopener">
              {SOURCE_PORTAL.name}
            </a>
            , administrat de {SOURCE_PORTAL.operator}. Fiecare text indică sursa exactă și data ultimei verificări.
          </p>
        </section>
        <nav aria-label="Informații" className="footer-nav">
          <h2 className="footer-heading">Informații</h2>
          <ul>
            <li>
              <Link href="/despre">Despre {SITE_DOMAIN}</Link>
            </li>
            <li>
              <Link href="/surse">Surse și verificare</Link>
            </li>
            <li>
              <Link href="/termeni">Termeni de utilizare</Link>
            </li>
            <li>
              <Link href="/confidentialitate">Confidențialitate</Link>
            </li>
          </ul>
        </nav>
        <nav aria-label="Consultare" className="footer-nav">
          <h2 className="footer-heading">Consultare</h2>
          <ul>
            {codes.flatMap((g) => g.codes).map((c) => (
              <li key={c.key}>
                <Link href={codePath(c.key)}>{c.label}</Link>
              </li>
            ))}
            <li>
              <Link href="/ultimele-modificari">Ultimele modificări</Link>
            </li>
            <li>
              <Link href="/cautare">Căutare</Link>
            </li>
          </ul>
        </nav>
      </div>
    </footer>
  );
}

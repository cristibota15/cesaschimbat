import type { Metadata } from "next";
import Link from "next/link";

export const metadata: Metadata = { title: "Pagina nu a fost găsită", robots: { index: false } };

export default function NotFound() {
  return (
    <div className="page page-narrow status-page">
      <p className="eyebrow">Eroare 404</p>
      <h1>Pagina nu a fost găsită</h1>
      <p className="lead">
        Adresa nu corespunde niciunui act sau articol din baza noastră. Este posibil ca linkul să fie greșit sau ca actul să nu fi fost încă preluat
        din sursă.
      </p>
      <form action="/cautare" method="get" role="search" className="inline-search">
        <label htmlFor="nf-q">Căutați actul sau articolul</label>
        <div className="inline-search-row">
          <input id="nf-q" name="q" type="search" />
          <button type="submit" className="button">
            Caută
          </button>
        </div>
      </form>
      <ul className="link-list">
        <li>
          <Link href="/">Pagina principală</Link>
        </li>
        <li>
          <Link href="/acte">Lista actelor</Link>
        </li>
      </ul>
    </div>
  );
}

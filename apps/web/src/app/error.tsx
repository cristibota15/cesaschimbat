"use client";

import Link from "next/link";
import { useEffect } from "react";

export default function ErrorPage({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  const digest = error && typeof error === "object" && "digest" in error && typeof error.digest === "string" ? error.digest : null;
  return (
    <div className="page page-narrow status-page" role="alert">
      <p className="eyebrow">Eroare temporară</p>
      <h1>Serviciul este temporar indisponibil</h1>
      <p className="lead">Nu am putut încărca datele necesare acestei pagini. Încercați din nou în câteva momente.</p>
      <p className="actions">
        <button type="button" className="button" onClick={() => retry()}>
          Încearcă din nou
        </button>
        <Link href="/">Pagina principală</Link>
      </p>
      {digest ? <p className="fine">Cod de referință: {digest}</p> : null}
    </div>
  );
}

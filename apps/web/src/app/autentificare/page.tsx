import { FEATURES } from "@/lib/features";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { firstParam, safeNextPath } from "@/lib/urls";
import { SignInForm } from "./SignInForm";

export const metadata: Metadata = { title: "Autentificare", robots: { index: false } };

export default async function SignInPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!FEATURES.accounts) notFound();
  const next = safeNextPath(firstParam((await searchParams)["next"]));
  return (
    <div className="page page-narrow">
      <header className="page-header">
        <h1>Autentificare</h1>
        <p className="lead">
          Introduceți adresa de e-mail. Vă trimitem un link de autentificare valabil 30 de minute. Nu folosim parole. Dacă nu aveți cont, acesta
          se creează la prima autentificare.
        </p>
      </header>
      <SignInForm next={next} />
      <p className="fine">Contul vă permite să salvați acte și articole, să urmăriți actele care vă interesează și să folosiți asistentul.</p>
    </div>
  );
}

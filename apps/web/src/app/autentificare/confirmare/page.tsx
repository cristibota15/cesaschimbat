import { FEATURES } from "@/lib/features";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { Suspense } from "react";
import { ConfirmSignIn } from "./ConfirmSignIn";

export const metadata: Metadata = { title: "Confirmare autentificare", robots: { index: false }, referrer: "no-referrer" };

export default function ConfirmPage() {
  if (!FEATURES.accounts) notFound();
  return (
    <div className="page page-narrow">
      <header className="page-header">
        <h1>Autentificare</h1>
      </header>
      <Suspense fallback={<p className="loading">Se verifică linkul…</p>}>
        <ConfirmSignIn />
      </Suspense>
    </div>
  );
}

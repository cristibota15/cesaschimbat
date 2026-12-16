import { FEATURES } from "@/lib/features";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { firstParam } from "@/lib/urls";
import { UnsubscribeButton } from "./UnsubscribeButton";

export const metadata: Metadata = { title: "Dezabonare de la e-mailuri", robots: { index: false } };

/**
 * Reached from the link in a notification email. Nothing changes until the
 * button is pressed, so mail scanners that open links do not unsubscribe anyone.
 */
export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!FEATURES.accounts) notFound();
  const token = firstParam((await searchParams)["t"]) ?? "";
  return (
    <div className="page page-narrow">
      <header className="page-header">
        <h1>Dezabonare de la e-mailuri</h1>
        <p className="lead">Nu veți mai primi pe e-mail rezumatul notificărilor. Notificările rămân vizibile în cont.</p>
      </header>
      {/^[0-9a-f-]{36}$/i.test(token) ? (
        <UnsubscribeButton token={token} />
      ) : (
        <p className="notice notice-warn">
          Linkul nu este complet. Folosiți linkul din e-mail sau schimbați setarea din <Link href="/cont#notificari-email">Contul meu</Link>.
        </p>
      )}
    </div>
  );
}

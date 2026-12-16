import { FEATURES } from "@/lib/features";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import Link from "next/link";
import { apiFetch, getSession, personalFetch } from "@/lib/api";
import { actReference } from "@/lib/labels";
import type { ActDetail, AssistantHistoryItem } from "@/lib/types";
import { firstParam } from "@/lib/urls";
import { AssistantForm } from "./AssistantForm";

export const metadata: Metadata = { title: "Asistent", robots: { index: false } };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function AssistantPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!FEATURES.assistant) notFound();
  const actParam = firstParam((await searchParams)["act"]);
  const session = await getSession();
  const act = actParam && UUID.test(actParam) ? await apiFetch<ActDetail>(`/v1/acts/${actParam}`).then((r) => (r.ok ? r.data : null)) : null;
  const history = session.state === "signed-in" ? await personalFetch<{ items: AssistantHistoryItem[] }>("/v1/assistant/history") : null;
  return (
    <div className="page page-narrow">
      <header className="page-header">
        <h1>Asistent</h1>
        <p className="lead">
          Puneți o întrebare despre legislație. Asistentul răspunde numai pe baza articolelor din baza noastră și citează fiecare pasaj folosit.
          Citatele sunt verificate automat cu textul stocat: un răspuns care nu se poate verifica nu este afișat.
        </p>
      </header>
      <div className="notice notice-plain">
        <p>
          Răspunsurile sunt informații juridice generale, nu consultanță juridică. Asistentul poate greși sau poate omite prevederi relevante:
          citiți întotdeauna articolele citate. Nu introduceți date personale în întrebări.
        </p>
      </div>
      {session.state === "signed-in" ? (
        <AssistantForm act={act ? { id: act.id, label: actReference(act), title: act.title } : null} />
      ) : (
        <p className="notice notice-info">
          Asistentul este disponibil după <Link href="/autentificare?next=/asistent">autentificare</Link>. Este gratuit, cu un număr limitat de
          întrebări pe zi.
        </p>
      )}
      {history?.ok && history.data.items.length ? (
        <section aria-labelledby="hist-h">
          <h2 id="hist-h">Întrebările dvs. recente</h2>
          <ol className="act-list">
            {history.data.items.map((h) => (
              <li key={h.id} className="act-item">
                <p className="act-item-title">{h.question}</p>
                <p className="act-item-sub">{h.status === "answered" ? (h.answer ?? "") : h.status === "withheld" ? "Răspuns neafișat: citatele nu au putut fi verificate." : (h.answer ?? "")}</p>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}

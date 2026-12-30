import { FEATURES } from "@/lib/features";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { getSessionForced, personalFetch } from "@/lib/api";
import { formatDate, formatDateTime } from "@/lib/format";
import { WATCH_KIND_LABEL } from "@/lib/labels";
import type { NotificationItem } from "@/lib/types";
import { actPath, amendmentsPath, comparePath, latestPath } from "@/lib/urls";
import { MarkAllRead } from "./MarkAllRead";

export const metadata: Metadata = { title: "Notificări", robots: { index: false } };

interface Payload {
  slug?: string;
  title?: string;
  sequence?: number;
  reason?: string;
  kind?: string;
  commonName?: string;
  watchKey?: string;
  publication?: { number?: string | number; date?: string; part?: string | null } | null;
  issue?: { number?: string | number; date?: string; part?: string | null } | null;
}

function gazette(g: Payload["publication"]): string | null {
  if (!g?.number) return null;
  const date = formatDate(g.date);
  return `M. Of.${g.part ? ` Partea ${g.part}` : ""} nr. ${g.number}${date ? ` din ${date}` : ""}`;
}

function NotificationBody({ n }: { n: NotificationItem }) {
  const p = (n.payload ?? {}) as Payload;
  const titleLink = p.slug ? <Link href={actPath(p.slug)}>{p.title ?? p.slug}</Link> : (p.title ?? "Notificare");
  if (n.kind === "watch.update") {
    const label = WATCH_KIND_LABEL[p.kind as keyof typeof WATCH_KIND_LABEL] ?? "Act nou";
    return (
      <>
        <p className="act-item-sub">
          <strong>{p.commonName ?? "Act favorit"}</strong>: {label.toLowerCase()}
        </p>
        <p className="act-item-title">{titleLink}</p>
        <p className="act-item-sub">
          {gazette(p.publication) ?? null}{" "}
          {p.slug && (p.kind === "AMENDS" || p.kind === "REPEALS") ? <Link href={amendmentsPath(p.slug)}>Versiune veche vs nouă</Link> : null}{" "}
          {p.watchKey ? <Link href={latestPath({ act: p.watchKey })}>Toate modificările</Link> : null}
        </p>
      </>
    );
  }
  if (n.kind === "watch.mo_notice") {
    return (
      <>
        <p className="act-item-sub">
          <strong>{p.commonName ?? "Act favorit"}</strong>: publicat în Monitorul Oficial; textul nu este încă disponibil pe site.
        </p>
        <p className="act-item-title">{p.title ?? "Act nou"}</p>
        <p className="act-item-sub">
          {gazette(p.issue)} <Link href="/ultimele-modificari">Vedeți ultimele modificări</Link>
        </p>
      </>
    );
  }
  return (
    <>
      <p className="act-item-title">{titleLink}</p>
      <p className="act-item-sub">
        {REASON[p.reason ?? ""] ?? "Text nou pentru un act favorit."}{" "}
        {p.slug && p.sequence && p.sequence > 1 ? <Link href={comparePath(p.slug, p.sequence - 1, p.sequence)}>Vedeți diferențele</Link> : null}
      </p>
    </>
  );
}

const REASON: Record<string, string> = {
  source: "Sursa oficială a furnizat un text nou, afișat acum.",
  accepted: "Un editor a confirmat un text nou al actului.",
  correction: "Un editor a corectat textul afișat.",
};

export default async function NotificationsPage() {
  if (!FEATURES.accounts) notFound();
  const session = await getSessionForced();
  if (session.state !== "signed-in") redirect("/autentificare?next=/cont/notificari");
  const r = await personalFetch<{ unread: number; items: NotificationItem[] }>("/v1/me/notifications");
  return (
    <div className="page page-narrow">
      <header className="page-header">
        <h1>Notificări</h1>
        <p className="lead">Noutățile pentru actele favorite: texte noi, acte care le modifică și publicări în Monitorul Oficial.</p>
      </header>
      {!r.ok ? (
        <p className="notice notice-warn">Notificările nu au putut fi încărcate.</p>
      ) : r.data.items.length ? (
        <>
          {r.data.unread ? <MarkAllRead /> : null}
          <ol className="act-list">
            {r.data.items.map((n) => (
              <li key={n.id} className="act-item">
                <div className="act-item-meta">
                  <span>{formatDateTime(n.createdAt)}</span>
                  {n.readAt ? null : <strong>nouă</strong>}
                </div>
                <NotificationBody n={n} />
              </li>
            ))}
          </ol>
        </>
      ) : (
        <p className="empty">
          Nu aveți notificări. Adăugați un act la favorite din pagina lui sau de pe pagina <Link href="/ultimele-modificari">Ultimele modificări</Link> pentru a fi anunțat când se
          schimbă. <Link href="/cont#alerte">Acte favorite</Link>
        </p>
      )}
    </div>
  );
}

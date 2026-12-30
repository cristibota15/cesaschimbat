import { FEATURES } from "@/lib/features";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { ValidationBadge } from "@/components/Status";
import { getSessionForced, personalFetch } from "@/lib/api";
import { displayKey } from "@/lib/document";
import { formatDate } from "@/lib/format";
import { actReference } from "@/lib/labels";
import type { Alert, Bookmark, MyPlan } from "@/lib/types";
import { actPath, articlePath } from "@/lib/urls";
import { AccountActions, EmailNotificationsToggle, ProfileForm, RemoveAlert, RemoveBookmark } from "./AccountClient";

export const metadata: Metadata = { title: "Contul meu", robots: { index: false } };

export default async function AccountPage() {
  if (!FEATURES.accounts) notFound();
  const session = await getSessionForced();
  if (session.state === "unavailable") {
    return (
      <div className="page page-narrow status-page">
        <h1>Contul nu este disponibil momentan</h1>
        <p className="lead">Încercați din nou peste câteva minute.</p>
      </div>
    );
  }
  if (session.state !== "signed-in") redirect("/autentificare?next=/cont");
  const [bookmarks, alerts, plan] = await Promise.all([
    personalFetch<{ items: Bookmark[] }>("/v1/me/bookmarks"),
    personalFetch<{ items: Alert[] }>("/v1/me/alerts"),
    personalFetch<MyPlan>("/v1/me/plan"),
  ]);
  const user = session.user;
  return (
    <div className="page">
      <header className="page-header">
        <h1>Contul meu</h1>
        <p className="lead">{user.email}</p>
      </header>
      <div className="with-sidebar">
        <nav className="sidebar-nav" aria-label="Contul meu">
          <ul>
            <li>
              <a href="#marcaje">Acte și articole salvate</a>
            </li>
            <li>
              <a href="#alerte">Acte favorite</a>
            </li>
            <li>
              <Link href="/cont/notificari">Notificări</Link>
            </li>
            <li>
              <a href="#notificari-email">Notificări pe e-mail</a>
            </li>
            <li>
              <a href="#plan">Limite de utilizare</a>
            </li>
            <li>
              <a href="#date">Datele mele</a>
            </li>
          </ul>
        </nav>
        <div className="stack">
          <section aria-labelledby="profil-h" className="card">
            <h2 id="profil-h">Profil</h2>
            <ProfileForm initialName={user.name} />
          </section>

          <section id="marcaje" aria-labelledby="marcaje-h">
            <h2 id="marcaje-h">Acte și articole salvate</h2>
            {!bookmarks.ok ? (
              <p className="notice notice-warn">Lista nu a putut fi încărcată.</p>
            ) : bookmarks.data.items.length ? (
              <ol className="act-list">
                {bookmarks.data.items.map((b) => (
                  <li key={b.id} className="act-item">
                    <div className="act-item-meta">
                      <span>{actReference(b.act)}</span>
                      {b.articleKey ? <span>art. {displayKey(b.articleKey)}</span> : null}
                      <span>salvat {formatDate(b.createdAt)}</span>
                    </div>
                    <p className="act-item-title">
                      <Link href={b.articleKey ? articlePath(b.act.slug, b.articleKey) : actPath(b.act.slug)}>{b.act.title}</Link>
                    </p>
                    {b.note ? <p className="act-item-sub">{b.note}</p> : null}
                    <div className="badges">
                      <ValidationBadge status={b.act.validationStatus} compact />
                      <RemoveBookmark id={b.id} />
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="empty">Nu ați salvat încă nimic. Folosiți „Salvează” lângă un articol sau „Salvați actul” pe pagina unui act.</p>
            )}
          </section>

          <section id="alerte" aria-labelledby="alerte-h">
            <h2 id="alerte-h">Acte favorite</h2>
            <p className="muted">
              Pentru fiecare act favorit primiți o notificare în cont când apare un text nou. Pentru Codul fiscal, norme și Codul de procedură
              fiscală, și când un act nou le modifică sau când apare în Monitorul Oficial.
            </p>
            {!alerts.ok ? (
              <p className="notice notice-warn">Lista nu a putut fi încărcată.</p>
            ) : alerts.data.items.length ? (
              <ol className="act-list">
                {alerts.data.items.map((a) => (
                  <li key={a.id} className="act-item">
                    <div className="act-item-meta">
                      <span>{actReference(a.act)}</span>
                      <span>favorit din {formatDate(a.createdAt)}</span>
                    </div>
                    <p className="act-item-title">
                      <Link href={actPath(a.act.slug)}>{a.act.title}</Link>
                    </p>
                    <div className="badges">
                      <RemoveAlert actId={a.act.id ?? ""} />
                    </div>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="empty">
                Nu aveți acte favorite. Folosiți „Adaugă la favorite” pe pagina unui act sau pe pagina <Link href="/ultimele-modificari">Ultimele modificări</Link>.
              </p>
            )}
          </section>

          <section id="notificari-email" aria-labelledby="notificari-email-h" className="card">
            <h2 id="notificari-email-h">Notificări pe e-mail</h2>
            <p className="muted">
              Notificările apar întotdeauna în cont. Dacă doriți, vi le trimitem și pe e-mail, la {user.email}, într-un singur mesaj care le adună
              pe cele noi. Fiecare e-mail are un link de dezabonare.
            </p>
            <EmailNotificationsToggle initial={user.emailNotifications} />
          </section>

          <section id="plan" aria-labelledby="plan-h" className="card">
            <h2 id="plan-h">Limite de utilizare</h2>
            <p className="muted">Serviciul este gratuit pentru toată lumea. Limitele de mai jos protejează serviciul de abuz.</p>
            {plan.ok ? (
              <dl className="facts">
                <dt>Întrebări către asistent azi</dt>
                <dd>
                  {plan.data.usage.assistantQuestionsToday} din {plan.data.limits.assistantQuestionsPerDay}
                </dd>
                <dt>Marcaje</dt>
                <dd>
                  {plan.data.usage.bookmarks} din {plan.data.limits.bookmarks}
                </dd>
                <dt>Acte favorite</dt>
                <dd>
                  {plan.data.usage.alerts} din {plan.data.limits.alerts}
                </dd>
              </dl>
            ) : (
              <p className="muted">Informațiile despre limite nu sunt disponibile.</p>
            )}
          </section>

          <section id="date" aria-labelledby="date-h" className="card">
            <h2 id="date-h">Datele mele</h2>
            <AccountActions />
          </section>
        </div>
      </div>
    </div>
  );
}

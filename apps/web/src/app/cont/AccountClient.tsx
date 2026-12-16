"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { clearSignedInHint } from "@/components/SessionContext";
import { clientApi, failureMessage } from "@/lib/client-api";

export function ProfileForm({ initialName }: { initialName: string | null }) {
  const [name, setName] = useState(initialName ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const r = await clientApi("/v1/me", { method: "PATCH", body: { name: name.trim() || null } });
    setMsg(r.ok ? { ok: true, text: "Salvat." } : { ok: false, text: failureMessage(r) });
  }
  return (
    <form onSubmit={save} className="stack">
      <div className="field">
        <label htmlFor="name" className="field-label">
          Nume (opțional)
        </label>
        <input id="name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} autoComplete="name" />
      </div>
      <p className="actions">
        <button type="submit" className="button button-secondary">
          Salvează
        </button>
        {msg ? (
          <span className={`form-message ${msg.ok ? "form-message-ok" : "form-message-error"}`} role="status">
            {msg.text}
          </span>
        ) : null}
      </p>
    </form>
  );
}

/** Saved as soon as it is changed. */
export function EmailNotificationsToggle({ initial }: { initial: boolean }) {
  const [on, setOn] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  async function change(next: boolean) {
    setBusy(true);
    setMsg(null);
    const r = await clientApi("/v1/me", { method: "PATCH", body: { emailNotifications: next } });
    setBusy(false);
    if (r.ok) {
      setOn(next);
      setMsg({ ok: true, text: next ? "Veți primi e-mailuri." : "Nu veți mai primi e-mailuri." });
    } else setMsg({ ok: false, text: failureMessage(r) });
  }
  return (
    <p className="actions">
      <label>
        <input type="checkbox" checked={on} disabled={busy} onChange={(e) => void change(e.target.checked)} /> Trimite-mi pe e-mail un rezumat al
        notificărilor noi
      </label>
      {msg ? (
        <span className={`form-message ${msg.ok ? "form-message-ok" : "form-message-error"}`} role="status">
          {msg.text}
        </span>
      ) : null}
    </p>
  );
}

export function RemoveBookmark({ id }: { id: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="link-button"
      disabled={busy}
      onClick={async () => {
        setBusy(true);
        await clientApi(`/v1/me/bookmarks/${id}`, { method: "DELETE" });
        router.refresh();
      }}
    >
      Șterge
    </button>
  );
}

export function RemoveAlert({ actId }: { actId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="link-button"
      disabled={busy || !actId}
      onClick={async () => {
        setBusy(true);
        await clientApi(`/v1/me/alerts/${actId}`, { method: "DELETE" });
        router.refresh();
      }}
    >
      Scoate din favorite
    </button>
  );
}

export function AccountActions() {
  const [confirm, setConfirm] = useState("");
  const [error, setError] = useState("");
  async function logout() {
    await clientApi("/v1/auth/logout", { method: "POST" });
    clearSignedInHint();
    window.location.assign("/");
  }
  async function remove(e: React.FormEvent) {
    e.preventDefault();
    const r = await clientApi("/v1/me", { method: "DELETE", body: { confirm: "STERGE" } });
    if (!r.ok) {
      setError(failureMessage(r));
      return;
    }
    clearSignedInHint();
    window.location.assign("/?cont-sters=1");
  }
  return (
    <div className="stack">
      <p>
        <a href="/api/v1/me/export" download="datele-mele.json">
          Descărcați toate datele contului (JSON)
        </a>
      </p>
      <p>
        <button type="button" className="button button-secondary" onClick={logout}>
          Ieșire din cont
        </button>
      </p>
      <form onSubmit={remove} className="stack">
        <p className="muted">
          Ștergerea contului elimină definitiv marcajele, actele favorite, notificările și întrebările adresate asistentului. Pentru confirmare,
          scrieți STERGE.
        </p>
        <div className="field">
          <label htmlFor="confirm-delete" className="field-label">
            Confirmare
          </label>
          <input id="confirm-delete" value={confirm} onChange={(e) => setConfirm(e.target.value)} autoComplete="off" />
        </div>
        {error ? (
          <p className="form-message form-message-error" role="alert">
            {error}
          </p>
        ) : null}
        <p>
          <button type="submit" className="button button-danger" disabled={confirm.trim() !== "STERGE"}>
            Șterge contul
          </button>
        </p>
      </form>
    </div>
  );
}

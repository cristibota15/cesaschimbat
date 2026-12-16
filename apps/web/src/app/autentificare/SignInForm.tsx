"use client";

import { useState } from "react";
import { clientApi, failureMessage } from "@/lib/client-api";

export function SignInForm({ next }: { next: string }) {
  const [email, setEmail] = useState("");
  const [state, setState] = useState<{ kind: "idle" | "busy" | "sent" | "error"; message?: string; devLink?: string }>({ kind: "idle" });

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setState({ kind: "busy" });
    try {
      sessionStorage.setItem("lege_next", next);
    } catch {
      /* storage unavailable: the user lands on /cont */
    }
    const r = await clientApi<{ sent: boolean; devLink?: string }>("/v1/auth/request-link", { method: "POST", body: { email } });
    if (r.ok) {
      setState({ kind: "sent", ...(r.data.devLink ? { devLink: r.data.devLink } : {}) });
      return;
    }
    const message =
      r.error === "EMAIL_INVALID" || r.error === "VALIDATION_FAILED"
        ? "Adresa de e-mail nu este validă."
        : r.error === "RATE_LIMITED"
          ? "Ați cerut prea multe linkuri pentru această adresă. Încercați din nou peste o oră."
          : r.error === "EMAIL_UNAVAILABLE"
            ? "Trimiterea e-mailurilor nu este disponibilă momentan."
            : failureMessage(r);
    setState({ kind: "error", message });
  }

  if (state.kind === "sent") {
    return (
      <div className="notice notice-info" role="status">
        <p className="notice-title">Verificați-vă e-mailul</p>
        <p>
          Dacă adresa <strong>{email}</strong> este corectă, veți primi în câteva minute un link de autentificare. Linkul poate fi folosit o singură
          dată.
        </p>
        {state.devLink ? (
          <p className="fine">
            Mediu de dezvoltare (nu este configurat un server de e-mail): <a href={state.devLink}>deschideți linkul de autentificare</a>.
          </p>
        ) : null}
      </div>
    );
  }

  return (
    <form onSubmit={submit} className="stack" noValidate>
      <div className="field">
        <label htmlFor="email" className="field-label">
          Adresa de e-mail
        </label>
        <input id="email" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
      </div>
      {state.kind === "error" ? (
        <p className="form-message form-message-error" role="alert">
          {state.message}
        </p>
      ) : null}
      <p className="actions">
        <button type="submit" className="button" disabled={state.kind === "busy" || !email.includes("@")}>
          {state.kind === "busy" ? "Se trimite…" : "Trimite linkul"}
        </button>
      </p>
    </form>
  );
}

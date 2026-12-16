"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { setSignedInHint } from "@/components/SessionContext";
import { clientApi, failureMessage } from "@/lib/client-api";
import { safeNextPath } from "@/lib/urls";

/**
 * The token is exchanged only after a click, so link scanners in mail
 * systems that open the URL do not use it up.
 */
export function ConfirmSignIn() {
  const token = useSearchParams().get("token") ?? "";
  const [state, setState] = useState<{ kind: "idle" | "busy" | "error"; message?: string }>({ kind: "idle" });

  if (!token) {
    return (
      <p className="notice notice-warn">
        Linkul nu conține un cod de autentificare. <Link href="/autentificare">Cereți un link nou</Link>.
      </p>
    );
  }

  async function confirm() {
    setState({ kind: "busy" });
    const r = await clientApi("/v1/auth/verify", { method: "POST", body: { token } });
    if (r.ok) {
      setSignedInHint();
      let next = "/cont";
      try {
        next = safeNextPath(sessionStorage.getItem("lege_next"));
        sessionStorage.removeItem("lege_next");
      } catch {
        /* default */
      }
      // Full navigation so the server renders the signed-in header.
      window.location.assign(next);
      return;
    }
    const message =
      r.error === "TOKEN_EXPIRED"
        ? "Linkul a expirat. Linkurile sunt valabile 30 de minute."
        : r.error === "TOKEN_USED"
          ? "Linkul a fost deja folosit."
          : r.error === "TOKEN_INVALID" || r.error === "VALIDATION_FAILED"
            ? "Linkul nu este valid."
            : failureMessage(r);
    setState({ kind: "error", message });
  }

  return (
    <div className="stack">
      {state.kind === "error" ? (
        <div className="notice notice-warn" role="alert">
          <p>{state.message}</p>
          <p>
            <Link href="/autentificare">Cereți un link nou</Link>
          </p>
        </div>
      ) : (
        <>
          <p>Apăsați butonul pentru a intra în cont pe acest dispozitiv.</p>
          <p className="actions">
            <button type="button" className="button" onClick={confirm} disabled={state.kind === "busy"}>
              {state.kind === "busy" ? "Se verifică…" : "Intră în cont"}
            </button>
          </p>
        </>
      )}
    </div>
  );
}

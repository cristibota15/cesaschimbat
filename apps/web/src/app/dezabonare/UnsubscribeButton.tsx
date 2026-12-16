"use client";

import Link from "next/link";
import { useState } from "react";
import { clientApi, failureMessage } from "@/lib/client-api";

export function UnsubscribeButton({ token }: { token: string }) {
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState("");
  async function unsubscribe() {
    setState("busy");
    setError("");
    const r = await clientApi("/v1/notifications/unsubscribe", { method: "POST", body: { token } });
    if (r.ok) setState("done");
    else {
      setState("idle");
      setError(failureMessage(r));
    }
  }
  if (state === "done") {
    return (
      <p className="notice notice-info" role="status">
        Gata: nu veți mai primi aceste e-mailuri. Le puteți reporni oricând din <Link href="/cont#notificari-email">Contul meu</Link>.
      </p>
    );
  }
  return (
    <p className="actions">
      <button type="button" className="button" disabled={state === "busy"} onClick={() => void unsubscribe()}>
        Opriți e-mailurile
      </button>
      {error ? (
        <span className="form-message form-message-error" role="alert">
          {error}
        </span>
      ) : null}
    </p>
  );
}

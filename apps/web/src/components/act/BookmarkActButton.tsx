"use client";

import Link from "next/link";
import { useState } from "react";
import { useSession } from "@/components/SessionContext";
import { clientApi, failureMessage } from "@/lib/client-api";

export function BookmarkActButton({ actId, path }: { actId: string; path: string }) {
  const session = useSession();
  const [state, setState] = useState<"idle" | "busy" | "saved">("idle");
  const [error, setError] = useState("");
  if (!session.signedIn) {
    return (
      <Link href={`/autentificare?next=${encodeURIComponent(path)}`} className="button button-secondary">
        Salvați actul
      </Link>
    );
  }
  async function save() {
    setState("busy");
    const r = await clientApi("/v1/me/bookmarks", { method: "PUT", body: { actId } });
    if (r.ok) setState("saved");
    else {
      setState("idle");
      setError(r.error === "LIMIT_REACHED" ? "Ați atins numărul maxim de marcaje pentru planul dvs." : failureMessage(r));
    }
  }
  return (
    <>
      <button type="button" className="button button-secondary" disabled={state !== "idle"} aria-pressed={state === "saved"} onClick={save}>
        {state === "saved" ? "Salvat în cont" : "Salvați actul"}
      </button>
      {error ? (
        <span className="form-message form-message-error" role="alert">
          {error}
        </span>
      ) : null}
    </>
  );
}

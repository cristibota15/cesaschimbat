"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useSession } from "@/components/SessionContext";
import { clientApi, failureMessage } from "@/lib/client-api";
import type { Alert } from "@/lib/types";

/**
 * Adds an act to the user's favorites ("alerts" in the API): the user is
 * notified in the account, and by email if they chose to, when it changes.
 */
export function FollowButton({ actId, path }: { actId: string; path: string }) {
  const session = useSession();
  const [following, setFollowing] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!session.signedIn) return;
    let live = true;
    void clientApi<{ items: Alert[] }>("/v1/me/alerts").then((r) => {
      if (live && r.ok) setFollowing(r.data.items.some((a) => a.act.id === actId && a.active));
    });
    return () => {
      live = false;
    };
  }, [actId, session.signedIn]);

  if (!session.signedIn) {
    return (
      <Link href={`/autentificare?next=${encodeURIComponent(path)}`} className="button button-secondary">
        Adaugă la favorite
      </Link>
    );
  }

  async function toggle() {
    setBusy(true);
    setError("");
    const r = await clientApi(`/v1/me/alerts/${actId}`, { method: following ? "DELETE" : "PUT" });
    setBusy(false);
    if (r.ok) setFollowing(!following);
    else setError(r.error === "LIMIT_REACHED" ? "Ați atins numărul maxim de acte favorite." : failureMessage(r));
  }

  return (
    <>
      <button type="button" className="button button-secondary" disabled={busy || following === null} onClick={toggle}>
        {following ? "Scoate din favorite" : "Adaugă la favorite"}
      </button>
      {error ? (
        <span className="form-message form-message-error" role="alert">
          {error}
        </span>
      ) : null}
    </>
  );
}

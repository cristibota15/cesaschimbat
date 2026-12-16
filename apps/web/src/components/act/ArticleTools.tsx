"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useSession } from "@/components/SessionContext";
import { clientApi, failureMessage } from "@/lib/client-api";
import { displayKey } from "@/lib/document";
import { articlePath } from "@/lib/urls";

/**
 * Behaviour for the "Copiază legătura" and "Salvează" buttons rendered by
 * DocumentText (one listener for the whole document, not one per article).
 */
export function ArticleTools({ actId, actSlug }: { actId: string; actSlug: string }) {
  const session = useSession();
  const router = useRouter();
  const [message, setMessage] = useState("");

  useEffect(() => {
    document.documentElement.classList.add("js");
    const onClick = async (e: MouseEvent) => {
      const target = e.target instanceof Element ? e.target.closest<HTMLButtonElement>("[data-copy-article],[data-save-article]") : null;
      if (!target) return;
      const copyKey = target.dataset["copyArticle"];
      const saveKey = target.dataset["saveArticle"];
      if (copyKey) {
        const url = `${window.location.origin}${articlePath(actSlug, copyKey)}`;
        try {
          await navigator.clipboard.writeText(url);
          setMessage(`Legătura către articolul ${displayKey(copyKey)} a fost copiată.`);
        } catch {
          setMessage(url);
        }
        return;
      }
      if (saveKey) {
        if (!session.signedIn) {
          router.push(`/autentificare?next=${encodeURIComponent(window.location.pathname + "#art-" + encodeURIComponent(saveKey))}`);
          return;
        }
        target.disabled = true;
        const r = await clientApi("/v1/me/bookmarks", { method: "PUT", body: { actId, articleKey: saveKey } });
        target.disabled = false;
        if (r.ok) {
          target.setAttribute("aria-pressed", "true");
          target.textContent = "Salvat";
          setMessage(`Articolul ${displayKey(saveKey)} a fost salvat în contul dvs.`);
        } else {
          setMessage(r.error === "LIMIT_REACHED" ? "Ați atins numărul maxim de marcaje pentru planul dvs." : failureMessage(r));
        }
      }
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [actId, actSlug, router, session.signedIn]);

  return (
    <p className="toast" role="status" aria-live="polite">
      {message}
    </p>
  );
}

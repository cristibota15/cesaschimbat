"use client";

import { useRouter } from "next/navigation";
import { clientApi } from "@/lib/client-api";

export function MarkAllRead() {
  const router = useRouter();
  return (
    <p className="actions">
      <button
        type="button"
        className="button button-secondary"
        onClick={async () => {
          await clientApi("/v1/me/notifications/read", { method: "POST", body: { all: true } });
          window.dispatchEvent(new Event("lege:notifications-changed"));
          router.refresh();
        }}
      >
        Marchează toate ca citite
      </button>
    </p>
  );
}

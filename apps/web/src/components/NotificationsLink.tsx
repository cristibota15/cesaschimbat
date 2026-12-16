"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { clientApi } from "@/lib/client-api";

const POLL_MS = 60_000;

/**
 * "Notificări" in the header, with the unread count. The count is refreshed
 * every minute while the tab is visible and when the user comes back to it,
 * so a new notification shows without reloading the page.
 */
export function NotificationsLink({ initialUnread }: { initialUnread: number | null }) {
  const [unread, setUnread] = useState(initialUnread);
  const [announce, setAnnounce] = useState("");
  const [fromServer, setFromServer] = useState(initialUnread);
  const last = useRef(initialUnread);

  // A server render (navigation, router.refresh after marking read) brings a fresh count.
  if (fromServer !== initialUnread) {
    setFromServer(initialUnread);
    setUnread(initialUnread);
  }
  useEffect(() => {
    last.current = fromServer;
  }, [fromServer]);

  useEffect(() => {
    let live = true;
    const refresh = async () => {
      if (document.visibilityState !== "visible") return;
      const r = await clientApi<{ unread: number }>("/v1/me/notifications/unread");
      if (!live || !r.ok) return;
      const next = r.data.unread;
      if (last.current !== null && next > last.current) {
        setAnnounce(next === 1 ? "Aveți o notificare nouă." : `Aveți ${next} notificări necitite.`);
      }
      last.current = next;
      setUnread(next);
    };
    const timer = window.setInterval(() => void refresh(), POLL_MS);
    const onVisible = () => void refresh();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("lege:notifications-changed", onVisible);
    return () => {
      live = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("lege:notifications-changed", onVisible);
    };
  }, []);

  return (
    <>
      <Link href="/cont/notificari" className="account-link">
        Notificări
        {unread ? (
          <span className="count" aria-label={`${unread} necitite`}>
            {unread}
          </span>
        ) : null}
      </Link>
      <span className="visually-hidden" role="status" aria-live="polite">
        {announce}
      </span>
    </>
  );
}

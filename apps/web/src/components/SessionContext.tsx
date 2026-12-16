"use client";

import { createContext, useContext, useEffect } from "react";
import { SIGNED_IN_HINT_COOKIE } from "@/lib/site";

export interface ClientSession {
  signedIn: boolean;
  /** Account features are unavailable (API missing or failing). */
  unavailable: boolean;
  email: string | null;
}

const SessionContext = createContext<ClientSession>({ signedIn: false, unavailable: false, email: null });

export function SessionProvider({ value, expired, children }: { value: ClientSession; expired: boolean; children: React.ReactNode }) {
  useEffect(() => {
    // The API no longer knows the session: drop the hint so the server stops asking.
    if (expired) clearSignedInHint();
  }, [expired]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): ClientSession {
  return useContext(SessionContext);
}

export function setSignedInHint() {
  document.cookie = `${SIGNED_IN_HINT_COOKIE}=1; Path=/; Max-Age=${60 * 60 * 24 * 30}; SameSite=Lax`;
}

export function clearSignedInHint() {
  document.cookie = `${SIGNED_IN_HINT_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
}

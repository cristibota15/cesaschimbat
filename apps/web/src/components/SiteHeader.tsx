import Link from "next/link";
import type { Session } from "@/lib/api";
import { FEATURES } from "@/lib/features";
import { SITE_NAME } from "@/lib/site";
import { CodesMenu, type CodeMenuGroup } from "./CodesMenu";
import { HeaderSearch } from "./HeaderSearch";
import { NavLink } from "./NavLink";
import { NotificationsLink } from "./NotificationsLink";

const NAV = [
  { href: "/zile", label: "Istoric pe zile" },
  { href: "/ultimele-modificari", label: "Ultimele modificări" },
  { href: "/cautare", label: "Căutare" },
  ...(FEATURES.assistant ? [{ href: "/asistent", label: "Asistent" }] : []),
  { href: "/surse", label: "Surse" },
];

export function SiteHeader({ session, codes }: { session: Session; codes: CodeMenuGroup[] }) {
  return (
    <header className="site-header">
      <div className="site-header-inner">
        <Link href="/" className="wordmark" aria-label={`${SITE_NAME}, pagina principală`}>
          <span className="wordmark-name">
            {/* The hyphen of "s-a" is drawn as a red revision bar (the logo). It stays a real "-" for copying and screen readers. */}
            {SITE_NAME.split("-")[0]}
            <span className="wordmark-dash">-</span>
            {SITE_NAME.split("-").slice(1).join("-")}
          </span>
          <span className="wordmark-tag">Codurile la zi, cu sursa la vedere</span>
        </Link>
        <HeaderSearch />
        {FEATURES.accounts ? (
          <div className="account-nav">
            {session.state === "signed-in" ? (
              <>
                <NotificationsLink initialUnread={session.unread} />
                <Link href="/cont" className="account-link">
                  Contul meu
                </Link>
              </>
            ) : (
              <Link href="/autentificare" className="account-link">
                Autentificare
              </Link>
            )}
          </div>
        ) : null}
      </div>
      <nav className="site-nav" aria-label="Navigare principală">
        {codes.map((g) => (
          <CodesMenu key={g.name} group={g} />
        ))}
        <ul>
          {NAV.map((n) => (
            <li key={n.href}>
              <NavLink href={n.href}>{n.label}</NavLink>
            </li>
          ))}
        </ul>
      </nav>
    </header>
  );
}

import type { Metadata, Viewport } from "next";
import { JsonLd } from "@/components/JsonLd";
import { SessionProvider } from "@/components/SessionContext";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { getSession } from "@/lib/api";
import { codeMenuGroups } from "@/lib/codes-menu";
import { SITE_DOMAIN, SITE_NAME, SITE_URL } from "@/lib/site";
import "@/styles/tokens.css";
import "@/styles/base.css";
import "@/styles/layout.css";
import "@/styles/components.css";
import "@/styles/reader.css";
import "@/styles/print.css";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${SITE_NAME}: Codurile României la zi, cu fiecare modificare la vedere`,
    template: `%s · ${SITE_NAME}`,
  },
  description:
    "Codul fiscal, Codul civil, Codul penal, Codul muncii, codurile de procedură și Normele Codului fiscal, la zi după legislatie.just.ro. La fiecare articol modificat vedeți textul vechi, textul nou, data de la care se aplică și actul care l-a schimbat.",
  applicationName: SITE_NAME,
  openGraph: { siteName: SITE_NAME, locale: "ro_RO", type: "website" },
  formatDetection: { telephone: false, email: false, address: false },
};

/** Tells Google the site's name ("Ce s-a schimbat", not the bare domain) and its logo. */
const SITE_LD = {
  "@context": "https://schema.org",
  "@graph": [
    { "@type": "WebSite", "@id": `${SITE_URL}/#website`, name: SITE_NAME, alternateName: SITE_DOMAIN, url: `${SITE_URL}/`, inLanguage: "ro", publisher: { "@id": `${SITE_URL}/#organization` } },
    { "@type": "Organization", "@id": `${SITE_URL}/#organization`, name: SITE_NAME, url: `${SITE_URL}/`, logo: `${SITE_URL}/apple-icon.png` },
  ],
};

export const viewport: Viewport = {
  themeColor: "#faf8f3",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const [session, codes] = await Promise.all([getSession(), codeMenuGroups()]);
  const clientSession = {
    signedIn: session.state === "signed-in",
    unavailable: session.state === "unavailable",
    email: session.state === "signed-in" ? session.user.email : null,
  };
  return (
    <html lang="ro">
      <body>
        <JsonLd data={SITE_LD} />
        <a href="#continut" className="skip-link">
          Sari la conținut
        </a>
        <SessionProvider value={clientSession} expired={session.state === "expired"}>
          <SiteHeader session={session} codes={codes} />
          <main id="continut" tabIndex={-1}>
            {children}
          </main>
          <SiteFooter codes={codes} />
        </SessionProvider>
      </body>
    </html>
  );
}

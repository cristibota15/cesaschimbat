import type { Metadata, Viewport } from "next";
import { SessionProvider } from "@/components/SessionContext";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";
import { getSession } from "@/lib/api";
import { SITE_NAME, SITE_URL } from "@/lib/site";
import "@/styles/tokens.css";
import "@/styles/base.css";
import "@/styles/layout.css";
import "@/styles/components.css";
import "@/styles/reader.css";
import "@/styles/print.css";

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${SITE_NAME}: Codul fiscal la zi, cu fiecare modificare la vedere`,
    template: `%s · ${SITE_NAME}`,
  },
  description:
    "Codul fiscal, Normele de aplicare și Codul de procedură fiscală, la zi după legislatie.just.ro. La fiecare articol modificat vedeți textul vechi, textul nou, data de la care se aplică și actul care l-a schimbat.",
  applicationName: SITE_NAME,
  openGraph: { siteName: SITE_NAME, locale: "ro_RO", type: "website" },
  formatDetection: { telephone: false, email: false, address: false },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#faf8f3" },
    { media: "(prefers-color-scheme: dark)", color: "#171614" },
  ],
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const session = await getSession();
  const clientSession = {
    signedIn: session.state === "signed-in",
    unavailable: session.state === "unavailable",
    email: session.state === "signed-in" ? session.user.email : null,
  };
  return (
    <html lang="ro">
      <body>
        <a href="#continut" className="skip-link">
          Sari la conținut
        </a>
        <SessionProvider value={clientSession} expired={session.state === "expired"}>
          <SiteHeader session={session} />
          <main id="continut" tabIndex={-1}>
            {children}
          </main>
          <SiteFooter />
        </SessionProvider>
      </body>
    </html>
  );
}

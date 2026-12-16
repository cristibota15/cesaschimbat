export const SITE_NAME = "Ce s-a schimbat";

/** The site's name inside a sentence ("cesaschimbat.ro afișează…"), where the phrase itself would read badly. */
export const SITE_DOMAIN = "cesaschimbat.ro";

/** Public origin used for canonical URLs, Open Graph and the sitemap. */
export const SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000").replace(/\/+$/, "");

/** Server-side API origin. Never exposed to the browser. */
export const API_URL = (process.env.API_URL ?? "http://localhost:4000").replace(/\/+$/, "");

/** Cache lifetime for public legal data (seconds). */
export const REVALIDATE_SECONDS = 300;

/**
 * Non-secret marker set in the browser after a successful sign-in. The session
 * itself is an httpOnly cookie set by the API; this only tells the server that
 * asking the API for the current user is worth a request.
 */
export const SIGNED_IN_HINT_COOKIE = "lege_signed_in";

export const SOURCE_PORTAL = {
  name: "Portalul Legislativ (legislatie.just.ro)",
  operator: "Ministerul Justiției",
  url: "https://legislatie.just.ro",
} as const;

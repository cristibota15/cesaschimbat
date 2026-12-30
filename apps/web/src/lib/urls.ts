// URL helpers. Article keys may contain "^" (17^1) and "#" (895#2, a duplicate
// kept from the source), so they are always percent-encoded in paths and fragments.

export function articleAnchorId(key: string): string {
  return `art-${key}`;
}

export function articleFragment(key: string): string {
  return `#art-${encodeURIComponent(key)}`;
}

export function actPath(slug: string): string {
  return `/acte/${encodeURIComponent(slug)}`;
}

export function actPagePath(slug: string, page: number): string {
  return page <= 1 ? actPath(slug) : `${actPath(slug)}/pagina/${page}`;
}

export function articlePath(slug: string, key: string): string {
  return `${actPath(slug)}/articolul/${encodeURIComponent(key)}`;
}

/** Resolves an article to the reading page that contains it (works for long, paginated acts). */
export function articleInTextPath(slug: string, key: string, version?: number): string {
  const base = `${actPath(slug)}/la/${encodeURIComponent(key)}`;
  return version ? `${base}?versiune=${version}` : base;
}

/** "Versiune veche vs nouă": what an amending act changes. */
export function amendmentsPath(slug: string): string {
  return `${actPath(slug)}/modificari`;
}

export function versionsPath(slug: string): string {
  return `${actPath(slug)}/versiuni`;
}

export function versionPath(slug: string, sequence: number, page = 1): string {
  const base = `${versionsPath(slug)}/${sequence}`;
  return page > 1 ? `${base}?pagina=${page}` : base;
}

export function comparePath(slug: string, from: number, to: number): string {
  return `${actPath(slug)}/compara?de=${from}&la=${to}`;
}

/** Decodes a route parameter once; Next may hand over encoded or decoded values. */
export function decodeParam(value: string): string {
  try {
    return value.includes("%") ? decodeURIComponent(value) : value;
  } catch {
    return value;
  }
}

/** Only same-site relative paths are accepted as post-login destinations. */
export function safeNextPath(value: string | null | undefined, fallback = "/cont"): string {
  if (!value || !value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  return value;
}

export function firstParam(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

export function pageParam(v: string | string[] | undefined, max = 10_000): number {
  const n = Number.parseInt(firstParam(v) ?? "1", 10);
  return Number.isFinite(n) && n >= 1 && n <= max ? n : 1;
}

// Fiscal codes, consolidated forms.

export function codePath(key: string): string {
  return `/cod/${encodeURIComponent(key)}`;
}

export function codeArticlePath(key: string, articleKey: string): string {
  return `${codePath(key)}/articolul/${encodeURIComponent(articleKey)}`;
}

export function codeChangesPath(key: string, page = 1): string {
  return page <= 1 ? `${codePath(key)}/modificari` : `${codePath(key)}/modificari?pagina=${page}`;
}

/** Anchor of one provision inside an article page. */
export function provisionAnchorId(provisionKey: string): string {
  return provisionKey ? `p-${provisionKey.replace(/#/g, "_").replace(/[^0-9A-Za-z^_]+/g, "-").replace(/^-|-$/g, "")}` : "articol";
}

// Latest acts touching the codes.

export const LATEST_PATH = "/ultimele-modificari";

export function latestPath({ act, applying }: { act?: string | undefined; applying?: boolean }): string {
  const q = new URLSearchParams();
  if (act) q.set("act", act);
  if (applying) q.set("tip", "aplicare");
  const qs = q.toString();
  return qs ? `${LATEST_PATH}?${qs}` : LATEST_PATH;
}

// History by day.

export function dayPath(date: string): string {
  return `/zile/${date}`;
}

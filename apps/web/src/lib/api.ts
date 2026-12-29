// Server-side API client. Used only from server components, route handlers and metadata functions.
import { cookies, headers } from "next/headers";
import { notFound } from "next/navigation";
import { cache } from "react";
import { FEATURES } from "./features";
import { API_URL, REVALIDATE_SECONDS, SIGNED_IN_HINT_COOKIE } from "./site";
import type {
  ActDetail,
  CodeArticleResponse,
  CodeChangesResponse,
  CodeDetail,
  CodeSearchResponse,
  CodeSummary,
  AmendmentsResponse,
  ArticleResponse,
  ChangeItem,
  CompareResponse,
  DayResponse,
  DaysResponse,
  DocumentResponse,
  ListResponse,
  StatsResponse,
  User,
  VersionsResponse,
  WatchFeed,
} from "./types";

/** The API could not be reached or answered with a server error. Rendered as "Serviciul este temporar indisponibil". */
export class ApiUnavailableError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = "ApiUnavailableError";
  }
}

export type ApiResult<T> = { ok: true; status: number; data: T } | { ok: false; status: number; error: string | null; body: unknown };

interface FetchOptions {
  /** Seconds the response may be cached (public data only). */
  revalidate?: number;
  /** Forward the visitor's cookies; implies no caching. */
  cookie?: string | null;
  noStore?: boolean;
  timeoutMs?: number;
}

/** Tag on every cached API answer; POST /revalidate expires them all after a sync (app/revalidate/route.ts). */
export const API_CACHE_TAG = "api";

/**
 * Proves to the API that the request comes from this server, so the per-IP
 * rate limit does not count every visitor's page as one client (apps/api/src/throttle.ts).
 * Server-only: never prefixed NEXT_PUBLIC_, never sent to browsers.
 */
const WEB_API_TOKEN = process.env.WEB_API_TOKEN ?? "";

export async function apiFetch<T>(path: string, opts: FetchOptions = {}): Promise<ApiResult<T>> {
  const headers: Record<string, string> = { accept: "application/json" };
  const personal = opts.cookie !== undefined;
  if (opts.cookie) headers["cookie"] = opts.cookie;
  if (WEB_API_TOKEN) headers["x-lege-web-token"] = WEB_API_TOKEN;
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      headers,
      signal: AbortSignal.timeout(opts.timeoutMs ?? 15_000),
      ...(personal || opts.noStore ? { cache: "no-store" as const } : { next: { revalidate: opts.revalidate ?? REVALIDATE_SECONDS, tags: [API_CACHE_TAG] } }),
    });
  } catch (err) {
    throw new ApiUnavailableError(`API unreachable for ${path}: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (res.ok) {
    if (res.status === 204) return { ok: true, status: res.status, data: undefined as T };
    return { ok: true, status: res.status, data: (await res.json()) as T };
  }
  const body: unknown = await res.json().catch(() => null);
  const error = body && typeof body === "object" && "error" in body && typeof body.error === "string" ? body.error : null;
  return { ok: false, status: res.status, error, body };
}

/** Public reads: 404 renders the not-found page, any other failure the "temporarily unavailable" page. */
async function publicGet<T>(path: string, revalidate = REVALIDATE_SECONDS): Promise<T> {
  const r = await apiFetch<T>(path, { revalidate });
  if (r.ok) return r.data;
  if (r.status === 404 || r.status === 400) notFound();
  throw new ApiUnavailableError(`API ${r.status} for ${path}`, r.status);
}

export const getAct = cache((slug: string) => publicGet<ActDetail>(`/v1/acts/${encodeURIComponent(slug)}`));

export const getVersions = cache((slug: string) => publicGet<VersionsResponse>(`/v1/acts/${encodeURIComponent(slug)}/versions`));

export const getArticle = cache((slug: string, key: string) =>
  publicGet<ArticleResponse>(`/v1/acts/${encodeURIComponent(slug)}/articles/${encodeURIComponent(key)}`),
);

export const getCompare = cache((slug: string, from: number, to: number) =>
  publicGet<CompareResponse>(`/v1/acts/${encodeURIComponent(slug)}/compare?from=${from}&to=${to}`),
);

export const getAmendments = cache((slug: string) => publicGet<AmendmentsResponse>(`/v1/acts/${encodeURIComponent(slug)}/amendments`));

/** Days with acts published in Monitorul Oficial, newest first. */
export const getDays = cache((before?: string) => publicGet<DaysResponse>(`/v1/days${before ? `?before=${encodeURIComponent(before)}` : ""}`));

export const getDay = cache((date: string) => publicGet<DayResponse>(`/v1/days/${encodeURIComponent(date)}`));

export const getCodes = cache(() => publicGet<{ items: CodeSummary[] }>("/v1/codes"));

export const getCode = cache((key: string) => publicGet<CodeDetail>(`/v1/codes/${encodeURIComponent(key)}`));

export const getCodeArticle = cache((key: string, article: string) =>
  publicGet<CodeArticleResponse>(`/v1/codes/${encodeURIComponent(key)}/articles/${encodeURIComponent(article)}`),
);

export const getCodeChanges = cache((key: string, page: number, limit: number, act?: string) => {
  const q = new URLSearchParams({ page: String(page), limit: String(limit) });
  if (act) q.set("act", act);
  return publicGet<CodeChangesResponse>(`/v1/codes/${encodeURIComponent(key)}/changes?${q}`);
});

export const searchCodes = cache((q: string, code?: string) => {
  const params = new URLSearchParams({ q, limit: "30" });
  if (code) params.set("code", code);
  return publicGet<CodeSearchResponse>(`/v1/codes/search?${params}`, 60);
});

export const getStats = cache(() => publicGet<StatsResponse>("/v1/stats"));

export const getChanges = cache((limit: number) => publicGet<{ items: ChangeItem[] }>(`/v1/changes?limit=${limit}`));

export const getWatchFeed = cache((scope: string, watch: string | undefined, kinds: string) => {
  const q = new URLSearchParams({ kinds, limit: "50", noticeDays: "14" });
  if (watch) q.set("watch", watch);
  return publicGet<WatchFeed>(`/v1/watch/${encodeURIComponent(scope)}?${q}`, 300);
});

export const listActs = cache((query: string) => publicGet<ListResponse>(`/v1/acts?${query}`));

// Full documents of codes exceed the 2 MB limit of Next's data cache (Codul civil is ~2.8 MB),
// so they are kept in a small in-process cache instead.
const DOC_TTL_MS = REVALIDATE_SECONDS * 1000;
const DOC_MAX_ENTRIES = 12;
const docCache = new Map<string, { at: number; value: Promise<DocumentResponse> }>();

function fetchDocument(slug: string, version?: number): Promise<DocumentResponse> {
  const path = `/v1/acts/${encodeURIComponent(slug)}/document${version ? `?version=${version}` : ""}`;
  const now = Date.now();
  const hit = docCache.get(path);
  if (hit && now - hit.at < DOC_TTL_MS) {
    docCache.delete(path);
    docCache.set(path, hit);
    return hit.value;
  }
  const value = (async () => {
    const r = await apiFetch<DocumentResponse>(path, { noStore: true, timeoutMs: 30_000 });
    if (r.ok) return r.data;
    if (r.status === 404 || r.status === 400) notFound();
    throw new ApiUnavailableError(`API ${r.status} for ${path}`, r.status);
  })();
  docCache.set(path, { at: now, value });
  value.catch(() => docCache.delete(path));
  while (docCache.size > DOC_MAX_ENTRIES) {
    const oldest = docCache.keys().next().value;
    if (oldest === undefined) break;
    docCache.delete(oldest);
  }
  return value;
}

export const getDocument = cache((slug: string, version?: number) => fetchDocument(slug, version));

// ---------------------------------------------------------------------------
// Signed-in visitor

export type Session =
  | { state: "anonymous" }
  | { state: "signed-in"; user: User; unread: number | null }
  /** The hint cookie is set but the API no longer recognises the session. */
  | { state: "expired" }
  /** Account features are not available (endpoint missing or API error). */
  | { state: "unavailable" };

/** The visitor's Cookie header, forwarded verbatim to the API. */
export async function requestCookieHeader(): Promise<string> {
  return (await headers()).get("cookie") ?? "";
}

/** Personal API call on behalf of the visitor. Never cached. */
export async function personalFetch<T>(path: string): Promise<ApiResult<T>> {
  return apiFetch<T>(path, { cookie: await requestCookieHeader() });
}

async function loadSession(force: boolean): Promise<Session> {
  // Accounts are switched off: nobody is signed in and the API is not asked.
  if (!FEATURES.accounts) return { state: "anonymous" };
  const jar = await cookies();
  if (!force && !jar.has(SIGNED_IN_HINT_COOKIE)) return { state: "anonymous" };
  try {
    const me = await personalFetch<{ user: User }>("/v1/me");
    if (me.ok) {
      const notes = await personalFetch<{ unread: number }>("/v1/me/notifications/unread");
      return { state: "signed-in", user: me.data.user, unread: notes.ok ? notes.data.unread : null };
    }
    if (me.status === 401) return { state: force ? "anonymous" : "expired" };
    return { state: "unavailable" };
  } catch {
    return { state: "unavailable" };
  }
}

/** Session for the site header: asks the API only when the sign-in hint cookie is present. */
export const getSession = cache(() => loadSession(false));

/** Session for account pages: always asks the API (the hint cookie may be missing). */
export const getSessionForced = cache(() => loadSession(true));

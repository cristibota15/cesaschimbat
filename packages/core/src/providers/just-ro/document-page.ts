import { SourceAccessDeniedError, SourceHttpError, SourceRateLimitedError, SourceUnavailableError } from "../../http/errors.js";
import { MinIntervalRateLimiter } from "../../http/rate-limiter.js";
import { withRetry } from "../../http/retry.js";

/**
 * Reads legislatie.just.ro document pages (/Public/DetaliiDocument/<id>), the
 * only place the portal shows consolidated forms (DATA_SOURCES.md §4). One
 * request per page, rate limited, with an honest User-Agent.
 */

export const JUST_RO_HTML_SOURCE_CODE = "just-ro-html";
export const JUST_RO_BASE_URL = "https://legislatie.just.ro";

export interface DocumentPageClientOptions {
  userAgent: string;
  baseUrl?: string;
  /** Minimum time between two requests. Pages are several MB: keep this generous. */
  minIntervalMs?: number;
  timeoutMs?: number;
  maxRetries?: number;
  /** Refuse bodies larger than this (bytes). */
  maxBytes?: number;
  fetchImpl?: typeof fetch;
}

export interface DocumentPage {
  url: string;
  body: string;
  httpStatus: number;
  contentType: string | null;
  fetchedAt: Date;
}

export class DocumentPageClient {
  readonly baseUrl: string;
  private readonly limiter: MinIntervalRateLimiter;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: DocumentPageClientOptions) {
    if (/mozilla|chrome|safari|gecko/i.test(opts.userAgent)) throw new Error("User-Agent must identify this client honestly, not as a browser");
    this.baseUrl = opts.baseUrl ?? JUST_RO_BASE_URL;
    this.limiter = new MinIntervalRateLimiter(opts.minIntervalMs ?? 5000);
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  pageUrl(id: string): string {
    if (!/^\d{1,9}$/.test(id)) throw new Error(`invalid document id "${id}"`);
    return `${this.baseUrl}/Public/DetaliiDocument/${id}`;
  }

  async fetchPage(id: string, signal?: AbortSignal): Promise<DocumentPage> {
    const url = this.pageUrl(id);
    const what = `document page ${id}`;
    const once = async (): Promise<DocumentPage> => {
      const timeoutMs = this.opts.timeoutMs ?? 120_000;
      const timeout = AbortSignal.timeout(timeoutMs);
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          headers: { "User-Agent": this.opts.userAgent, Accept: "text/html" },
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch (err) {
        if (signal?.aborted) throw err;
        throw new SourceUnavailableError(`${what}: network error (${timeout.aborted ? `timeout after ${timeoutMs} ms` : String(err)})`, null, { cause: err });
      }
      if (res.status === 401 || res.status === 403) throw new SourceAccessDeniedError(`${what}: HTTP ${res.status}`, res.status);
      if (res.status === 429) throw new SourceRateLimitedError(`${what}: HTTP 429`, null);
      if (res.status >= 500) throw new SourceUnavailableError(`${what}: HTTP ${res.status}`, res.status);
      if (res.status >= 400) throw new SourceHttpError(`${what}: HTTP ${res.status}`, res.status);
      const body = await res.text();
      const max = this.opts.maxBytes ?? 40_000_000;
      if (body.length > max) throw new SourceHttpError(`${what}: body larger than ${max} bytes`, res.status);
      return { url: res.url || url, body, httpStatus: res.status, contentType: res.headers.get("content-type"), fetchedAt: new Date() };
    };
    return withRetry(() => this.limiter.schedule(once), {
      retries: this.opts.maxRetries ?? 2,
      baseDelayMs: 10_000,
      maxDelayMs: 120_000,
      ...(signal ? { signal } : {}),
    });
  }
}

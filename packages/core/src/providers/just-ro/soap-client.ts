import {
  SourceAccessDeniedError,
  SourceError,
  SourceFaultError,
  SourceHttpError,
  SourceRateLimitedError,
  SourceUnavailableError,
} from "../../http/errors.js";
import { MinIntervalRateLimiter } from "../../http/rate-limiter.js";
import { withRetry, type RetryOptions } from "../../http/retry.js";
import type { SearchQuery } from "../types.js";
import { parseTokenResponse } from "./soap-parser.js";

export const SOAP_ENV_NS = "http://schemas.xmlsoap.org/soap/envelope/";
export const SERVICE_NS = "http://tempuri.org/";
export const DATA_NS = "http://schemas.datacontract.org/2004/07/FreeWebService";
export const DEFAULT_ENDPOINT = "https://legislatie.just.ro/apiws/FreeWebService.svc/SOAP";

export interface JustRoSoapClientOptions {
  endpoint?: string;
  userAgent: string;
  timeoutMs?: number;
  minIntervalMs?: number;
  maxRetries?: number;
  /** How long a token is reused before calling GetToken again. Not documented by the source. */
  tokenTtlMs?: number;
  fetchImpl?: typeof fetch;
  retry?: Partial<Pick<RetryOptions, "sleep" | "random" | "baseDelayMs" | "maxDelayMs" | "onRetry">>;
  now?: () => number;
}

export interface SoapHttpResponse {
  body: string;
  httpStatus: number;
  contentType: string | null;
  fetchedAt: Date;
}

export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export function buildGetTokenEnvelope(): string {
  return (
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<soap:Envelope xmlns:soap="${SOAP_ENV_NS}"><soap:Body>` +
    `<GetToken xmlns="${SERVICE_NS}"/>` +
    `</soap:Body></soap:Envelope>`
  );
}

function field(tag: string, value: string | number | undefined): string {
  if (value === undefined || value === "") return `<free:${tag}/>`;
  return `<free:${tag}>${escapeXml(String(value))}</free:${tag}>`;
}

export function buildSearchEnvelope(query: SearchQuery, page: number, pageSize: number, token: string): string {
  if (!Number.isInteger(page) || page < 1) throw new RangeError(`Invalid page ${page}`);
  const model =
    field("NumarPagina", page) +
    field("RezultatePagina", pageSize) +
    field("SearchAn", query.year) +
    field("SearchNumar", query.number) +
    field("SearchText", query.text?.trim()) +
    field("SearchTitlu", query.title?.trim());
  return (
    `<?xml version="1.0" encoding="utf-8"?>` +
    `<soap:Envelope xmlns:soap="${SOAP_ENV_NS}" xmlns:tem="${SERVICE_NS}" xmlns:free="${DATA_NS}">` +
    `<soap:Body><tem:Search><tem:SearchModel>${model}</tem:SearchModel>` +
    `<tem:tokenKey>${escapeXml(token)}</tem:tokenKey></tem:Search></soap:Body></soap:Envelope>`
  );
}

function parseRetryAfter(value: string | null): number | null {
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const at = Date.parse(value);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
}

/**
 * Minimal SOAP 1.1 client for FreeWebService. Hand-written envelopes; no SOAP
 * framework, so every byte sent and received is visible and testable.
 */
export class JustRoSoapClient {
  readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;
  private readonly limiter: MinIntervalRateLimiter;
  private readonly now: () => number;
  private token: { value: string; obtainedAt: number } | null = null;

  constructor(private readonly opts: JustRoSoapClientOptions) {
    this.endpoint = opts.endpoint ?? DEFAULT_ENDPOINT;
    this.fetchImpl = opts.fetchImpl ?? fetch;
    this.now = opts.now ?? Date.now;
    this.limiter = new MinIntervalRateLimiter(opts.minIntervalMs ?? 2000, this.now);
  }

  /** One HTTP POST with timeout, mapped to SourceError subclasses. No retries. */
  private async postOnce(envelope: string, action: string, signal?: AbortSignal): Promise<SoapHttpResponse> {
    const timeout = AbortSignal.timeout(this.opts.timeoutMs ?? 60_000);
    const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
    let res: Response;
    try {
      res = await this.fetchImpl(this.endpoint, {
        method: "POST",
        headers: {
          "Content-Type": "text/xml; charset=utf-8",
          SOAPAction: `"${SERVICE_NS}IFreeWebService/${action}"`,
          "User-Agent": this.opts.userAgent,
          Accept: "text/xml",
        },
        body: envelope,
        signal: combined,
      });
    } catch (err) {
      if (signal?.aborted) throw err;
      const reason = timeout.aborted ? `timeout after ${this.opts.timeoutMs ?? 60_000} ms` : String(err);
      throw new SourceUnavailableError(`${action}: network error (${reason})`, null, { cause: err });
    }

    const body = await res.text();
    const contentType = res.headers.get("content-type");
    const out: SoapHttpResponse = { body, httpStatus: res.status, contentType, fetchedAt: new Date(this.now()) };

    if (res.status === 401 || res.status === 403) {
      throw new SourceAccessDeniedError(`${action}: HTTP ${res.status} from ${this.endpoint}`, res.status);
    }
    if (res.status === 429) {
      throw new SourceRateLimitedError(`${action}: HTTP 429`, parseRetryAfter(res.headers.get("retry-after")));
    }
    if (res.status >= 500 && !/xml/i.test(contentType ?? "")) {
      throw new SourceUnavailableError(`${action}: HTTP ${res.status}`, res.status);
    }
    // SOAP 1.1 faults come back as HTTP 500 with an XML body: let the parser surface them.
    if (res.status >= 400 && res.status !== 500) {
      throw new SourceHttpError(`${action}: HTTP ${res.status}`, res.status);
    }
    return out;
  }

  private post(envelope: string, action: string, signal?: AbortSignal): Promise<SoapHttpResponse> {
    return withRetry(() => this.limiter.schedule(() => this.postOnce(envelope, action, signal)), {
      retries: this.opts.maxRetries ?? 3,
      baseDelayMs: this.opts.retry?.baseDelayMs ?? 1000,
      maxDelayMs: this.opts.retry?.maxDelayMs ?? 30_000,
      ...(this.opts.retry?.sleep ? { sleep: this.opts.retry.sleep } : {}),
      ...(this.opts.retry?.random ? { random: this.opts.retry.random } : {}),
      ...(this.opts.retry?.onRetry ? { onRetry: this.opts.retry.onRetry } : {}),
      ...(signal ? { signal } : {}),
    });
  }

  async getToken(signal?: AbortSignal, forceRefresh = false): Promise<string> {
    const ttl = this.opts.tokenTtlMs ?? 30 * 60_000;
    if (!forceRefresh && this.token && this.now() - this.token.obtainedAt < ttl) {
      return this.token.value;
    }
    const res = await this.post(buildGetTokenEnvelope(), "GetToken", signal);
    const value = parseTokenResponse(res.body, res.httpStatus);
    this.token = { value, obtainedAt: this.now() };
    return value;
  }

  /**
   * Raw Search call. Returns the HTTP response untouched so the caller can
   * persist it before parsing. A SOAP fault is retried once with a fresh
   * token, because token expiry semantics are undocumented.
   */
  async search(query: SearchQuery, page: number, pageSize: number, signal?: AbortSignal): Promise<SoapHttpResponse> {
    const attempt = async (forceRefresh: boolean) => {
      const token = await this.getToken(signal, forceRefresh);
      return this.post(buildSearchEnvelope(query, page, pageSize, token), "Search", signal);
    };
    const first = await attempt(false);
    if (/<(?:\w+:)?Fault[\s>]/.test(first.body)) {
      return attempt(true);
    }
    return first;
  }
}

export function isSourceError(err: unknown): err is SourceError {
  return err instanceof SourceError;
}

export { SourceFaultError };

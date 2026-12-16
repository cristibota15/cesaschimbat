import { SourceAccessDeniedError, SourceHttpError, SourceRateLimitedError, SourceUnavailableError } from "../../http/errors.js";
import { MinIntervalRateLimiter } from "../../http/rate-limiter.js";
import { withRetry } from "../../http/retry.js";
import { normalizeInline } from "../../text/normalize.js";
import { parseRomanianDate, type CalendarDate } from "../../text/romanian-dates.js";

/**
 * monitoruloficial.ro home page, block "Cele mai recente acte publicate în
 * Monitorul Oficial, Partea I" (DATA_SOURCES.md §2). Only the home page is
 * read: issue pages need a browser session, robots.txt disallows /docs/ and the
 * site's internal API, and we use none of them. The block lists the 12 newest
 * acts, so it is a same-day signal, never a complete record.
 */

export const MO_SOURCE_CODE = "monitoruloficial-ro";
export const MO_BASE_URL = "https://monitoruloficial.ro";
export const MO_HOME_KEY = "home:latest-acts";

export interface MoLatestAct {
  /** "1024", or "963 bis". */
  issueNumber: string;
  issueDate: CalendarDate;
  /** "I" or "I bis". */
  part: "I" | "I bis";
  issuer: string;
  title: string;
  /** Without "Nr.": "1294"; thousands separators removed. Null when not listed. */
  actNumber: string | null;
  actDate: CalendarDate | null;
  /** Absolute URL of the issue as linked. We never fetch it. */
  issueUrl: string;
}

export interface MoLatestParseResult {
  /** False when the block's heading is missing: the page layout changed. */
  blockFound: boolean;
  records: MoLatestAct[];
  failures: Array<{ index: number; reason: string; fragment: string }>;
}

const NAMED_ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", bdquo: "„", rdquo: "”", ldquo: "“" };

export function decodeHtmlText(html: string): string {
  const text = html
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === "#") {
        const code = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) ? String.fromCodePoint(code) : m;
      }
      return NAMED_ENTITIES[e.toLowerCase()] ?? m;
    });
  return normalizeInline(text);
}

const DATE = /^(\d{1,2})\s+(\p{L}+)\s+(\d{4})$/u;

function parseDate(s: string): CalendarDate | null {
  const m = DATE.exec(s.trim());
  return m ? parseRomanianDate(m[1]!, m[2]!.toLowerCase(), m[3]!) : null;
}

const BLOCK_HEADING = /Cele mai recente acte publicate [îi]n Monitorul Oficial,\s*Partea I/iu;

export function parseLatestActs(html: string, baseUrl = MO_BASE_URL): MoLatestParseResult {
  const heading = BLOCK_HEADING.exec(html);
  if (!heading) return { blockFound: false, records: [], failures: [] };
  // The block ends where its section ends; slides never contain </section>.
  const from = heading.index;
  const sectionEnd = html.indexOf("</section>", from);
  const block = html.slice(from, sectionEnd > 0 ? sectionEnd : from + 200_000);
  const slides = block.split(/<div\s+class="swiper-slide"\s*>/i).slice(1);

  const records: MoLatestAct[] = [];
  const failures: MoLatestParseResult["failures"] = [];
  slides.forEach((slide, index) => {
    const fail = (reason: string) => failures.push({ index, reason, fragment: slide.slice(0, 4000) });
    const link = /<a\s[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i.exec(slide);
    if (!link) return fail("no issue link");
    const issue = /M\.\s*Of\.\s*nr\.\s*<strong>([\s\S]*?)<\/strong>\s*din\s*<strong>([\s\S]*?)<\/strong>/i.exec(link[2]!);
    if (!issue) return fail("no issue number and date");
    const rawIssue = decodeHtmlText(issue[1]!);
    const issueMatch = /^(\d{1,4})\s*(bis)?$/iu.exec(rawIssue);
    if (!issueMatch) return fail(`unexpected issue number "${rawIssue}"`);
    const bis = !!issueMatch[2] || /--PI-?bis--|--\d+\s*bis--|bis--\d{4}\.html$/i.test(link[1]!);
    const issueDate = parseDate(decodeHtmlText(issue[2]!));
    if (!issueDate) return fail(`unparseable issue date "${decodeHtmlText(issue[2]!)}"`);

    const paragraphs = [...slide.matchAll(/<p\b([^>]*)>([\s\S]*?)<\/p>/gi)].map((p) => ({ attrs: p[1] ?? "", html: p[2] ?? "" }));
    const issuer = paragraphs.find((p) => /class="[^"]*\bpemt\b/i.test(p.attrs));
    const nr = paragraphs.find((p) => /class="[^"]*\bpnr\b/i.test(p.attrs));
    const titleP = paragraphs.find((p) => !/class=/i.test(p.attrs) && decodeHtmlText(p.html).length > 0);
    if (!titleP) return fail("no title");
    const title = decodeHtmlText(titleP.html);

    let actNumber: string | null = null;
    let actDate: CalendarDate | null = null;
    if (nr) {
      const parts = nr.html.split(/<br\s*\/?>/i).map(decodeHtmlText);
      const n = /^Nr\.\s*([\d.]+(?:\s*\^\s*\d+)?)$/iu.exec(parts[0] ?? "");
      if (n) actNumber = n[1]!.replace(/\./g, "").replace(/\s+/g, "");
      actDate = parts[1] ? parseDate(parts[1]) : null;
    }

    let issueUrl: string;
    try {
      issueUrl = new URL(link[1]!, baseUrl).toString();
    } catch {
      return fail(`bad link "${link[1]}"`);
    }
    records.push({
      issueNumber: bis ? `${issueMatch[1]} bis` : issueMatch[1]!,
      issueDate,
      part: bis ? "I bis" : "I",
      issuer: issuer ? decodeHtmlText(issuer.html) : "",
      title,
      actNumber,
      actDate,
      issueUrl,
    });
  });
  return { blockFound: true, records, failures };
}

export interface MonitorulOficialClientOptions {
  userAgent: string;
  baseUrl?: string;
  timeoutMs?: number;
  minIntervalMs?: number;
  maxRetries?: number;
  fetchImpl?: typeof fetch;
}

export interface HttpPage {
  url: string;
  body: string;
  httpStatus: number;
  contentType: string | null;
  fetchedAt: Date;
}

/** Reads the home page only. One request per call, rate limited, honest User-Agent. */
export class MonitorulOficialClient {
  readonly baseUrl: string;
  private readonly limiter: MinIntervalRateLimiter;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly opts: MonitorulOficialClientOptions) {
    if (/mozilla|chrome|safari|gecko/i.test(opts.userAgent)) throw new Error("User-Agent must identify this client honestly, not as a browser");
    this.baseUrl = opts.baseUrl ?? MO_BASE_URL;
    this.limiter = new MinIntervalRateLimiter(opts.minIntervalMs ?? 3000);
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async fetchHome(signal?: AbortSignal): Promise<HttpPage> {
    const url = `${this.baseUrl}/`;
    const once = async (): Promise<HttpPage> => {
      const timeoutMs = this.opts.timeoutMs ?? 30_000;
      const timeout = AbortSignal.timeout(timeoutMs);
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          headers: { "User-Agent": this.opts.userAgent, Accept: "text/html" },
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch (err) {
        if (signal?.aborted) throw err;
        throw new SourceUnavailableError(`home page: network error (${timeout.aborted ? `timeout after ${timeoutMs} ms` : String(err)})`, null, { cause: err });
      }
      const body = await res.text();
      if (res.status === 401 || res.status === 403) throw new SourceAccessDeniedError(`home page: HTTP ${res.status}`, res.status);
      if (res.status === 429) throw new SourceRateLimitedError("home page: HTTP 429", null);
      if (res.status >= 500) throw new SourceUnavailableError(`home page: HTTP ${res.status}`, res.status);
      if (res.status >= 400) throw new SourceHttpError(`home page: HTTP ${res.status}`, res.status);
      return { url: res.url || url, body, httpStatus: res.status, contentType: res.headers.get("content-type"), fetchedAt: new Date() };
    };
    return withRetry(() => this.limiter.schedule(once), {
      retries: this.opts.maxRetries ?? 2,
      baseDelayMs: 5_000,
      maxDelayMs: 60_000,
      ...(signal ? { signal } : {}),
    });
  }
}

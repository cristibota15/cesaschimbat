import { SourceError } from "../../http/errors.js";
import { parseSearchResponse } from "../just-ro/soap-parser.js";
import type {
  AvailabilityResult,
  LegislativeProvider,
  ProviderCapability,
  SearchPage,
  SearchQuery,
} from "../types.js";

/**
 * FOR TESTS AND LOCAL DEVELOPMENT ONLY.
 *
 * Replays stored legislatie.just.ro SOAP Search responses through the real
 * parser. It is never authoritative: data imported through it can not reach
 * VERIFIED status or be publicly indexed.
 */
export interface FixturePage {
  body: string;
  httpStatus?: number;
}

export class FixtureSoapProvider implements LegislativeProvider {
  readonly baseUrl = "fixture://";
  readonly authoritative = false;
  readonly capabilities: ReadonlySet<ProviderCapability> = new Set(["search", "search.fullText"]);
  readonly calls: Array<{ query: SearchQuery; page: number }> = [];

  constructor(
    readonly code: string,
    readonly name: string,
    private readonly pages: FixturePage[] | ((query: SearchQuery, page: number) => FixturePage | Error),
    readonly pageSize = 10,
  ) {
    if (!code.startsWith("fixture:")) {
      throw new Error('Fixture provider codes must start with "fixture:"');
    }
  }

  async searchPage(query: SearchQuery, page: number): Promise<SearchPage> {
    this.calls.push({ query, page });
    const entry = typeof this.pages === "function" ? this.pages(query, page) : this.pages[page - 1];
    if (entry instanceof Error) throw entry;
    const fixture = entry ?? { body: emptySearchResponse() };
    const httpStatus = fixture.httpStatus ?? 200;
    const raw = {
      body: fixture.body,
      httpStatus,
      contentType: "text/xml; charset=utf-8",
      fetchedAt: new Date(),
      requestSummary: { operation: "Search", query, page, pageSize: this.pageSize, fixture: this.code },
    };
    try {
      const { records, failures } = parseSearchResponse(fixture.body, httpStatus);
      return { page, records, failures, raw, isLastPage: records.length + failures.length < this.pageSize };
    } catch (err) {
      if (err instanceof SourceError) err.rawPayload = raw;
      throw err;
    }
  }

  async checkAvailability(): Promise<AvailabilityResult> {
    return { status: "AVAILABLE", detail: "fixture", checkedAt: new Date(), latencyMs: 0 };
  }
}

export function emptySearchResponse(): string {
  return (
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>' +
    '<SearchResponse xmlns="http://tempuri.org/"><SearchResult xmlns:a="http://schemas.datacontract.org/2004/07/FreeWebService"/>' +
    "</SearchResponse></s:Body></s:Envelope>"
  );
}

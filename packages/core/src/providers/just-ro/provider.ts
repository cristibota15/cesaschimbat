import { SourceError } from "../../http/errors.js";
import type {
  AvailabilityResult,
  LegislativeProvider,
  ProviderCapability,
  SearchPage,
  SearchQuery,
} from "../types.js";
import { JustRoSoapClient, type JustRoSoapClientOptions } from "./soap-client.js";
import { parseSearchResponse } from "./soap-parser.js";

/**
 * The page size the API actually honours. Per ro-eli-mcp's findings the API
 * returns at most 10 records per page regardless of RezultatePagina.
 * Unverified by us (the source is not reachable from our network, see DATA_SOURCES.md).
 */
export const JUST_RO_PAGE_SIZE = 10;

export const JUST_RO_SOURCE_CODE = "just-ro-soap";

export class JustRoSoapProvider implements LegislativeProvider {
  readonly code = JUST_RO_SOURCE_CODE;
  readonly name = "Portal Legislativ (Ministerul Justiției) — FreeWebService SOAP";
  readonly baseUrl = "https://legislatie.just.ro";
  readonly authoritative = true;
  // Only what the documented API offers. No version history, no change feed,
  // no fetch-by-id operation exists in the documented contract.
  readonly capabilities: ReadonlySet<ProviderCapability> = new Set(["search", "search.fullText"]);
  readonly pageSize = JUST_RO_PAGE_SIZE;
  private readonly client: JustRoSoapClient;

  constructor(options: JustRoSoapClientOptions | JustRoSoapClient) {
    this.client = options instanceof JustRoSoapClient ? options : new JustRoSoapClient(options);
  }

  async searchPage(query: SearchQuery, page: number, signal?: AbortSignal): Promise<SearchPage> {
    const res = await this.client.search(query, page, this.pageSize, signal);
    const raw = {
      body: res.body,
      httpStatus: res.httpStatus,
      contentType: res.contentType,
      fetchedAt: res.fetchedAt,
      requestSummary: { operation: "Search", query, page, pageSize: this.pageSize },
    };
    try {
      const { records, failures } = parseSearchResponse(res.body, res.httpStatus);
      const total = records.length + failures.length;
      return { page, records, failures, raw, isLastPage: total < this.pageSize };
    } catch (err) {
      if (err instanceof SourceError) err.rawPayload = raw;
      throw err;
    }
  }

  async checkAvailability(signal?: AbortSignal): Promise<AvailabilityResult> {
    const started = Date.now();
    try {
      await this.client.getToken(signal, true);
      return {
        status: "AVAILABLE",
        detail: "GetToken succeeded",
        checkedAt: new Date(),
        latencyMs: Date.now() - started,
      };
    } catch (err) {
      const detail = err instanceof Error ? err.message : String(err);
      const status =
        err instanceof SourceError && err.code === "SOURCE_ACCESS_DENIED"
          ? "ACCESS_DENIED"
          : err instanceof SourceError && err.code === "SOURCE_FAULT"
            ? "DEGRADED"
            : "UNAVAILABLE";
      return { status, detail, checkedAt: new Date(), latencyMs: Date.now() - started };
    }
  }
}

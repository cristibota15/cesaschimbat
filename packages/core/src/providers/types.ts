/**
 * A legislative source. Providers declare only what the source actually
 * supports; callers must check `capabilities` before relying on an operation.
 */

export type ProviderCapability =
  /** Paged search returning act records. */
  | "search"
  /** Search results include the full act text inline. */
  | "search.fullText"
  /** Fetch one act by its source identifier. */
  | "fetchById"
  /** List historical/consolidated versions of an act. */
  | "listVersions"
  /** Query acts changed since a timestamp. */
  | "changedSince"
  /** Structured amendment/relationship data. */
  | "amendments";

export interface SearchQuery {
  title?: string | undefined;
  text?: string | undefined;
  year?: number | undefined;
  number?: number | undefined;
}

/** Exactly what came over the wire, kept for RawSourceDocument. */
export interface RawPayload {
  body: string;
  httpStatus: number;
  contentType: string | null;
  fetchedAt: Date;
  requestSummary: Record<string, unknown>;
}

/**
 * One act as the source describes it. Field values are verbatim from the
 * source (no normalization); `rawFragment` is the record's own XML.
 */
export interface SourceActRecord {
  sourceIdentifier: string;
  sourceUrl: string;
  rawActType: string;
  rawNumber: string | null;
  rawTitle: string;
  rawText: string;
  rawIssuingAuthority: string | null;
  rawPublicationName: string | null;
  /** "DataVigoare" as given, e.g. "2018-02-02". Semantics not documented by the source. */
  rawEffectiveDate: string | null;
  rawFragment: string;
}

/** A record present in the response that could not be turned into a SourceActRecord. */
export interface RecordParseFailure {
  index: number;
  rawFragment: string;
  reason: string;
}

export interface SearchPage {
  page: number;
  records: SourceActRecord[];
  failures: RecordParseFailure[];
  raw: RawPayload;
  /** True when fewer records than the page size were returned. */
  isLastPage: boolean;
}

export interface AvailabilityResult {
  status: "AVAILABLE" | "DEGRADED" | "ACCESS_DENIED" | "UNAVAILABLE";
  detail: string;
  checkedAt: Date;
  latencyMs: number | null;
}

export interface LegislativeProvider {
  readonly code: string;
  readonly name: string;
  readonly baseUrl: string;
  /** True only for official publishers of the text (not third-party captures). */
  readonly authoritative: boolean;
  readonly capabilities: ReadonlySet<ProviderCapability>;
  /** Maximum records per page the source returns. */
  readonly pageSize: number;

  searchPage(query: SearchQuery, page: number, signal?: AbortSignal): Promise<SearchPage>;
  checkAvailability(signal?: AbortSignal): Promise<AvailabilityResult>;
}

export function assertCapability(provider: LegislativeProvider, capability: ProviderCapability): void {
  if (!provider.capabilities.has(capability)) {
    throw new Error(`Provider ${provider.code} does not support "${capability}"`);
  }
}

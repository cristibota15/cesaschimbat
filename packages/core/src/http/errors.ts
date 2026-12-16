import type { RawPayload } from "../providers/types.js";

/**
 * Source errors carry a stable `code` (persisted on ImportJob.errorCode)
 * and whether retrying can help.
 */
export abstract class SourceError extends Error {
  abstract readonly code: string;
  abstract readonly retryable: boolean;
  readonly httpStatus: number | null;
  /** The response that triggered the error, when one was received. Persisted as raw evidence. */
  rawPayload?: RawPayload;

  constructor(message: string, httpStatus: number | null = null, options?: { cause?: unknown }) {
    super(message, options);
    this.name = new.target.name;
    this.httpStatus = httpStatus;
  }
}

/** 401/403. The source refuses this client or network. Retrying will not help. */
export class SourceAccessDeniedError extends SourceError {
  readonly code = "SOURCE_ACCESS_DENIED";
  readonly retryable = false;
}

/** 429. */
export class SourceRateLimitedError extends SourceError {
  readonly code = "SOURCE_RATE_LIMITED";
  readonly retryable = true;
  constructor(
    message: string,
    readonly retryAfterMs: number | null,
  ) {
    super(message, 429);
  }
}

/** 5xx, network failure or timeout. */
export class SourceUnavailableError extends SourceError {
  readonly code = "SOURCE_UNAVAILABLE";
  readonly retryable = true;
}

/** SOAP Fault returned by the service. */
export class SourceFaultError extends SourceError {
  readonly code = "SOURCE_FAULT";
  readonly retryable = false;
  constructor(
    message: string,
    readonly faultCode: string | null,
    httpStatus: number | null,
  ) {
    super(message, httpStatus);
  }
}

/** The response does not have the shape we know. Possibly a source format change. */
export class SourceFormatError extends SourceError {
  readonly code = "SOURCE_FORMAT_CHANGED";
  readonly retryable = false;
}

/** Other unexpected HTTP status. */
export class SourceHttpError extends SourceError {
  readonly code = "SOURCE_HTTP_ERROR";
  readonly retryable = false;
}

export function isRetryable(err: unknown): boolean {
  return err instanceof SourceError ? err.retryable : false;
}

export function errorCode(err: unknown): string {
  if (err instanceof SourceError) return err.code;
  return "INTERNAL_ERROR";
}

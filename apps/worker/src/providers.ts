import { DocumentPageClient, JUST_RO_SOURCE_CODE, JustRoSoapProvider, MonitorulOficialClient, type LegislativeProvider } from "@lege/core";
import type { WorkerConfig } from "./config.js";

/** Providers the worker may run. Fixture providers are deliberately absent. */
export function createProvider(code: string, config: WorkerConfig): LegislativeProvider {
  if (code === JUST_RO_SOURCE_CODE) {
    return new JustRoSoapProvider({
      endpoint: config.JUST_RO_SOAP_ENDPOINT,
      userAgent: config.JUST_RO_USER_AGENT,
      timeoutMs: config.JUST_RO_TIMEOUT_MS,
      minIntervalMs: config.JUST_RO_MIN_INTERVAL_MS,
      maxRetries: config.JUST_RO_MAX_RETRIES,
    });
  }
  throw new Error(`Unknown provider "${code}"`);
}

/** monitoruloficial.ro home page reader; same honest User-Agent as the portal client. */
export function createMoClient(config: WorkerConfig): MonitorulOficialClient {
  return new MonitorulOficialClient({
    userAgent: config.JUST_RO_USER_AGENT,
    baseUrl: config.MO_BASE_URL.replace(/\/$/, ""),
    timeoutMs: config.MO_TIMEOUT_MS,
    minIntervalMs: config.MO_MIN_INTERVAL_MS,
  });
}

/** legislatie.just.ro document pages (consolidated forms); same honest User-Agent. */
export function createDocumentPageClient(config: WorkerConfig): DocumentPageClient {
  return new DocumentPageClient({
    userAgent: config.JUST_RO_USER_AGENT,
    timeoutMs: Math.max(config.JUST_RO_TIMEOUT_MS, 120_000),
    minIntervalMs: config.CONSOLIDATED_MIN_INTERVAL_MS,
  });
}

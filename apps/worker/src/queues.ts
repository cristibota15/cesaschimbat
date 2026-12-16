import { z } from "zod";

export const INGEST_QUEUE = "ingest";
export const INGEST_DLQ = "ingest-dead-letter";
export const MAINTENANCE_QUEUE = "maintenance";

export const SearchQuerySchema = z
  .object({
    title: z.string().trim().min(2).max(200).optional(),
    text: z.string().trim().min(2).max(200).optional(),
    year: z.number().int().min(1800).max(2100).optional(),
    number: z.number().int().min(1).max(100_000).optional(),
  })
  .strict()
  .refine((q) => Object.values(q).some((v) => v !== undefined), "At least one search field is required");

export const IngestJobSchema = z.object({
  importJobId: z.uuid(),
  providerCode: z.string(),
  query: SearchQuerySchema,
  maxPages: z.number().int().min(1),
  /** Continue from the stored checkpoint even on a first attempt (admin retry of a failed job). */
  resume: z.boolean().optional(),
  /** Watch scope ("fiscal") that queued it: own page cap, and classification runs afterwards. */
  watch: z.string().min(1).max(40).optional(),
});
export type IngestJobData = z.infer<typeof IngestJobSchema>;

export type MaintenanceJobName = "source-health" | "freshness" | "reprocess" | "search-sync" | "watch-sync" | "watch-classify" | "mo-latest" | "notify-email" | "consolidated-sync";

/** Queue the legislatie.just.ro searches of a watch scope. */
export const WatchSyncJobSchema = z.object({ scope: z.string().min(1).max(40) }).strict();

/** Rebuild derived data from stored raw records. Database only; never contacts a source. */
export const ReprocessJobSchema = z
  .object({
    importJobId: z.uuid(),
    sourceId: z.uuid(),
    legalActIds: z.array(z.uuid()).min(1).max(1000).optional(),
    limit: z.number().int().min(1).max(10_000).optional(),
    dryRun: z.boolean().optional(),
  })
  .strict();
export type ReprocessJobData = z.infer<typeof ReprocessJobSchema>;

/** Default BullMQ options for ingest jobs: few retries, long backoff, keep failures. */
export const INGEST_JOB_OPTIONS = {
  attempts: 4,
  backoff: { type: "exponential" as const, delay: 60_000 },
  removeOnComplete: { age: 7 * 24 * 3600, count: 1000 },
  removeOnFail: false,
};

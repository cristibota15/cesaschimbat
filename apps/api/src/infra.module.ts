import { createPrismaClient, type Db } from "@lege/db";
import { Global, Inject, Module, type OnApplicationShutdown } from "@nestjs/common";
import { Queue } from "bullmq";
import { Meilisearch } from "meilisearch";
import { Redis } from "ioredis";
import { API_CONFIG, loadConfig, type ApiConfig } from "./config.js";

export const DB = Symbol("DB");
export const REDIS = Symbol("REDIS");
export const INGEST_QUEUE = Symbol("INGEST_QUEUE");
export const MAINTENANCE_QUEUE = Symbol("MAINTENANCE_QUEUE");
export const SEARCH = Symbol("SEARCH");
/** Must match apps/worker/src/queues.ts. */
export const INGEST_QUEUE_NAME = "ingest";
export const MAINTENANCE_QUEUE_NAME = "maintenance";

/*
 * Redis (queues) and Meilisearch are optional: on Vercel neither runs, and the
 * providers below are null. Every consumer checks for null and answers 503.
 */

class InfraLifecycle implements OnApplicationShutdown {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis | null,
    @Inject(INGEST_QUEUE) private readonly queue: Queue | null,
    @Inject(MAINTENANCE_QUEUE) private readonly maintenance: Queue | null,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await this.queue?.close().catch(() => undefined);
    await this.maintenance?.close().catch(() => undefined);
    await this.redis?.quit().catch(() => undefined);
    await this.db.$disconnect();
  }
}

@Global()
@Module({
  providers: [
    { provide: API_CONFIG, useFactory: () => loadConfig() },
    { provide: DB, inject: [API_CONFIG], useFactory: (c: ApiConfig) => createPrismaClient(c.DATABASE_URL, { poolMax: c.DATABASE_POOL_MAX }) },
    {
      provide: REDIS,
      inject: [API_CONFIG],
      useFactory: (c: ApiConfig) => (c.REDIS_URL ? new Redis(c.REDIS_URL, { maxRetriesPerRequest: null, lazyConnect: false }) : null),
    },
    {
      provide: INGEST_QUEUE,
      inject: [REDIS],
      useFactory: (redis: Redis | null) => (redis ? new Queue(INGEST_QUEUE_NAME, { connection: redis }) : null),
    },
    {
      provide: MAINTENANCE_QUEUE,
      inject: [REDIS],
      useFactory: (redis: Redis | null) => (redis ? new Queue(MAINTENANCE_QUEUE_NAME, { connection: redis }) : null),
    },
    {
      provide: SEARCH,
      inject: [API_CONFIG],
      useFactory: (c: ApiConfig) => (c.MEILI_URL ? new Meilisearch({ host: c.MEILI_URL, apiKey: c.MEILI_MASTER_KEY }) : null),
    },
    InfraLifecycle,
  ],
  exports: [API_CONFIG, DB, REDIS, INGEST_QUEUE, MAINTENANCE_QUEUE, SEARCH],
})
export class InfraModule {}

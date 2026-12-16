import type { Db } from "@lege/db";
import { Controller, Get, HttpStatus, Inject, Res } from "@nestjs/common";
import { SkipThrottle } from "@nestjs/throttler";
import type { Response } from "express";
import type { Redis } from "ioredis";
import { API_CONFIG, type ApiConfig } from "./config.js";
import { DB, REDIS } from "./infra.module.js";

type Check = { status: "up" | "down"; latencyMs: number; error?: string } | { status: "disabled" };

async function timed(fn: () => Promise<unknown>): Promise<Check> {
  const t = Date.now();
  try {
    await Promise.race([fn(), new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), 3000))]);
    return { status: "up", latencyMs: Date.now() - t };
  } catch (err) {
    return { status: "down", latencyMs: Date.now() - t, error: err instanceof Error ? err.message : String(err) };
  }
}

@SkipThrottle()
@Controller("health")
export class HealthController {
  constructor(
    @Inject(DB) private readonly db: Db,
    @Inject(REDIS) private readonly redis: Redis | null,
    @Inject(API_CONFIG) private readonly config: ApiConfig,
  ) {}

  /** Liveness: the process is running. */
  @Get("live")
  live() {
    return { status: "ok" };
  }

  /** Readiness: dependencies reachable. 503 if any configured one is down; Redis and Meilisearch may be "disabled" (Vercel). */
  @Get()
  async ready(@Res({ passthrough: true }) res: Response) {
    const redisClient = this.redis;
    const meiliUrl = this.config.MEILI_URL;
    const disabled: Check = { status: "disabled" };
    const [database, redis, search] = await Promise.all([
      timed(() => this.db.$queryRaw`SELECT 1`),
      redisClient ? timed(() => redisClient.ping()) : disabled,
      meiliUrl
        ? timed(async () => {
            const r = await fetch(new URL("/health", meiliUrl), { signal: AbortSignal.timeout(3000) });
            if (!r.ok) throw new Error(`HTTP ${r.status}`);
          })
        : disabled,
    ]);
    const ok = [database, redis, search].every((c) => c.status !== "down");
    res.status(ok ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
    return { status: ok ? "ok" : "degraded", checks: { database, redis, search } };
  }
}

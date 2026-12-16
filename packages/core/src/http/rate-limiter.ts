import { sleep as defaultSleep } from "./retry.js";

/**
 * Runs calls one at a time and enforces a minimum interval between their starts.
 * One instance per source per process. Cross-process limiting is done by the
 * BullMQ queue limiter (see apps/worker).
 */
export class MinIntervalRateLimiter {
  private chain: Promise<unknown> = Promise.resolve();
  private lastStart = Number.NEGATIVE_INFINITY;

  constructor(
    private readonly minIntervalMs: number,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = defaultSleep,
  ) {}

  schedule<T>(fn: () => Promise<T>): Promise<T> {
    const result = this.chain.then(async () => {
      const wait = this.lastStart + this.minIntervalMs - this.now();
      if (wait > 0) await this.sleep(wait);
      this.lastStart = this.now();
      return fn();
    });
    // The chain must survive a failed call.
    this.chain = result.then(
      () => undefined,
      () => undefined,
    );
    return result;
  }
}

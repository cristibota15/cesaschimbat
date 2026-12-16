import { describe, expect, it } from "vitest";
import { MinIntervalRateLimiter } from "../../src/http/rate-limiter.js";

function setup(minInterval: number) {
  let clock = 0;
  const now = () => clock;
  const sleep = async (ms: number) => {
    clock += ms;
  };
  return { limiter: new MinIntervalRateLimiter(minInterval, now, sleep), now, advance: (ms: number) => (clock += ms) };
}

function deferred<T = void>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise((r) => setTimeout(r, 0));

describe("MinIntervalRateLimiter", () => {
  it("runs calls strictly sequentially", async () => {
    const { limiter } = setup(0);
    const events: string[] = [];
    const d1 = deferred();
    const p1 = limiter.schedule(async () => {
      events.push("start1");
      await d1.promise;
      events.push("end1");
    });
    const p2 = limiter.schedule(async () => {
      events.push("start2");
    });
    await tick();
    expect(events).toEqual(["start1"]);
    d1.resolve();
    await Promise.all([p1, p2]);
    expect(events).toEqual(["start1", "end1", "start2"]);
  });

  it("enforces the minimum interval between starts", async () => {
    const { limiter, now } = setup(1000);
    const starts: number[] = [];
    const run = () =>
      limiter.schedule(async () => {
        starts.push(now());
      });
    await Promise.all([run(), run(), run()]);
    expect(starts).toEqual([0, 1000, 2000]);
  });

  it("does not wait when the interval has already elapsed", async () => {
    const { limiter, now, advance } = setup(1000);
    const starts: number[] = [];
    const run = () =>
      limiter.schedule(async () => {
        starts.push(now());
      });
    await run();
    advance(5000);
    await run();
    expect(starts).toEqual([0, 5000]);
  });

  it("measures the interval from start, not end, of the previous call", async () => {
    const { limiter, now, advance } = setup(1000);
    const starts: number[] = [];
    await limiter.schedule(async () => {
      starts.push(now());
      advance(400);
    });
    await limiter.schedule(async () => {
      starts.push(now());
    });
    expect(starts).toEqual([0, 1000]);
  });

  it("keeps the chain alive after a rejection", async () => {
    const { limiter } = setup(0);
    const p1 = limiter.schedule(async () => {
      throw new Error("boom");
    });
    const p2 = limiter.schedule(async () => "second");
    await expect(p1).rejects.toThrow("boom");
    await expect(p2).resolves.toBe("second");
  });

  it("propagates results and rejections to the right caller", async () => {
    const { limiter } = setup(10);
    const results = await Promise.allSettled([
      limiter.schedule(async () => "a"),
      limiter.schedule(async () => {
        throw new Error("b");
      }),
      limiter.schedule(async () => 3),
    ]);
    expect(results[0]).toEqual({ status: "fulfilled", value: "a" });
    expect(results[1]?.status).toBe("rejected");
    expect((results[1] as PromiseRejectedResult).reason.message).toBe("b");
    expect(results[2]).toEqual({ status: "fulfilled", value: 3 });
  });
});

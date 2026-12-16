import { describe, expect, it, vi } from "vitest";
import {
  SourceAccessDeniedError,
  SourceFormatError,
  SourceRateLimitedError,
  SourceUnavailableError,
} from "../../src/http/errors.js";
import { backoffDelay, sleep, withRetry } from "../../src/http/retry.js";

const base = { retries: 3, baseDelayMs: 100, maxDelayMs: 1000, random: () => 1 };

function setup() {
  const sleepMock = vi.fn(async (_ms: number, _signal?: AbortSignal) => {});
  return { sleepMock, opts: { ...base, sleep: sleepMock } };
}

describe("backoffDelay", () => {
  it("grows exponentially and is capped", () => {
    const o = { baseDelayMs: 100, maxDelayMs: 1000 };
    expect([0, 1, 2, 3].map((a) => backoffDelay(a, o, () => 1))).toEqual([100, 200, 400, 800]);
    expect(backoffDelay(4, o, () => 1)).toBe(1000);
    expect(backoffDelay(30, o, () => 1)).toBe(1000);
  });

  it("applies full jitter", () => {
    const o = { baseDelayMs: 100, maxDelayMs: 1000 };
    expect(backoffDelay(1, o, () => 0)).toBe(0);
    expect(backoffDelay(1, o, () => 0.5)).toBe(100);
  });
});

describe("withRetry", () => {
  it("returns immediately on success", async () => {
    const { sleepMock, opts } = setup();
    const fn = vi.fn(async () => "ok");
    await expect(withRetry(fn, opts)).resolves.toBe("ok");
    expect(fn).toHaveBeenCalledTimes(1);
    expect(sleepMock).not.toHaveBeenCalled();
  });

  it("retries retryable errors then succeeds, passing the attempt index", async () => {
    const { opts } = setup();
    const fn = vi
      .fn<(a: number) => Promise<string>>()
      .mockRejectedValueOnce(new SourceUnavailableError("x"))
      .mockRejectedValueOnce(new SourceUnavailableError("x"))
      .mockResolvedValue("ok");
    await expect(withRetry(fn, opts)).resolves.toBe("ok");
    expect(fn.mock.calls.map((c) => c[0])).toEqual([0, 1, 2]);
  });

  it("throws after `retries` retries", async () => {
    const { sleepMock, opts } = setup();
    const err = new SourceUnavailableError("down");
    const fn = vi.fn(async () => {
      throw err;
    });
    await expect(withRetry(fn, opts)).rejects.toBe(err);
    expect(fn).toHaveBeenCalledTimes(4);
    expect(sleepMock.mock.calls.map((c) => c[0])).toEqual([100, 200, 400]);
  });

  it("with retries 0 does not retry", async () => {
    const { opts } = setup();
    const fn = vi.fn(async () => {
      throw new SourceUnavailableError("x");
    });
    await expect(withRetry(fn, { ...opts, retries: 0 })).rejects.toBeInstanceOf(SourceUnavailableError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["SourceAccessDeniedError", () => new SourceAccessDeniedError("x", 403)],
    ["SourceFormatError", () => new SourceFormatError("x")],
    ["plain Error", () => new Error("x")],
  ])("does not retry %s", async (_n, make) => {
    const { sleepMock, opts } = setup();
    const fn = vi.fn(async () => {
      throw make();
    });
    await expect(withRetry(fn, opts)).rejects.toThrow("x");
    expect(fn).toHaveBeenCalledTimes(1);
    expect(sleepMock).not.toHaveBeenCalled();
  });

  it("honours a custom isRetryable", async () => {
    const { opts } = setup();
    const fn = vi.fn(async () => {
      throw new Error("x");
    });
    await expect(withRetry(fn, { ...opts, isRetryable: () => true, retries: 2 })).rejects.toThrow("x");
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it("honours retryAfterMs, capped at maxDelayMs", async () => {
    const { sleepMock, opts } = setup();
    const fn = vi
      .fn<(a: number) => Promise<string>>()
      .mockRejectedValueOnce(new SourceRateLimitedError("x", 500))
      .mockRejectedValueOnce(new SourceRateLimitedError("x", 5000))
      .mockResolvedValue("ok");
    await withRetry(fn, opts);
    expect(sleepMock.mock.calls.map((c) => c[0])).toEqual([500, 1000]);
  });

  it("ignores a null retryAfterMs", async () => {
    const { sleepMock, opts } = setup();
    const fn = vi
      .fn<(a: number) => Promise<string>>()
      .mockRejectedValueOnce(new SourceRateLimitedError("x", null))
      .mockResolvedValue("ok");
    await withRetry(fn, opts);
    expect(sleepMock.mock.calls[0]?.[0]).toBe(100);
  });

  it("keeps the larger of backoff and retryAfterMs", async () => {
    const { sleepMock, opts } = setup();
    const fn = vi
      .fn<(a: number) => Promise<string>>()
      .mockRejectedValueOnce(new SourceRateLimitedError("x", 10))
      .mockResolvedValue("ok");
    await withRetry(fn, opts);
    expect(sleepMock.mock.calls[0]?.[0]).toBe(100);
  });

  it("calls onRetry with attempts 1..n", async () => {
    const { opts } = setup();
    const onRetry = vi.fn();
    const fn = vi.fn(async () => {
      throw new SourceUnavailableError("x");
    });
    await expect(withRetry(fn, { ...opts, onRetry })).rejects.toBeDefined();
    expect(onRetry.mock.calls.map((c) => c[0].attempt)).toEqual([1, 2, 3]);
    expect(onRetry.mock.calls.map((c) => c[0].delayMs)).toEqual([100, 200, 400]);
    expect(onRetry.mock.calls[0]?.[0].error).toBeInstanceOf(SourceUnavailableError);
  });

  it("stops retrying when the signal is aborted", async () => {
    const { sleepMock, opts } = setup();
    const ac = new AbortController();
    const fn = vi.fn(async () => {
      ac.abort();
      throw new SourceUnavailableError("x");
    });
    await expect(withRetry(fn, { ...opts, signal: ac.signal })).rejects.toBeInstanceOf(SourceUnavailableError);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(sleepMock).not.toHaveBeenCalled();
  });
});

describe("sleep", () => {
  it("rejects immediately when already aborted", async () => {
    const ac = new AbortController();
    ac.abort(new Error("stop"));
    await expect(sleep(10_000, ac.signal)).rejects.toThrow("stop");
  });

  it("rejects when aborted while waiting", async () => {
    const ac = new AbortController();
    const p = sleep(10_000, ac.signal);
    ac.abort(new Error("stop"));
    await expect(p).rejects.toThrow("stop");
  });

  it("resolves after the delay", async () => {
    await expect(sleep(1)).resolves.toBeUndefined();
  });
});

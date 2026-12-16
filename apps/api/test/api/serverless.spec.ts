import { expect, test } from "@playwright/test";
import { FEATURES_OFF_PORT, TEST_CRON_SECRET, TEST_ENV, TEST_WEB_TOKEN } from "../../playwright.config";
import { ErrorBody } from "./schemas";

// The server on FEATURES_OFF_PORT runs as on Vercel: no Redis, no Meilisearch, cron routes on.
const offURL = `http://localhost:${FEATURES_OFF_PORT}`;
const auth = { authorization: `Bearer ${TEST_CRON_SECRET}` };

function bucharestHour(): number {
  return Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Bucharest", hour: "numeric", hourCycle: "h23" }).format(new Date()));
}

test("health reports Redis and Meilisearch as disabled, not down", async ({ playwright }) => {
  const ctx = await playwright.request.newContext({ baseURL: offURL });
  try {
    const res = await ctx.get("/health");
    expect(res.status()).toBe(200);
    const body = (await res.json()) as { status: string; checks: Record<string, { status: string }> };
    expect(body.status).toBe("ok");
    expect(body.checks["database"]?.status).toBe("up");
    expect(body.checks["redis"]?.status).toBe("disabled");
    expect(body.checks["search"]?.status).toBe("disabled");
  } finally {
    await ctx.dispose();
  }
});

test("search without Meilisearch is 503 SEARCH_DISABLED; the codes search still works", async ({ playwright }) => {
  const ctx = await playwright.request.newContext({ baseURL: offURL });
  try {
    const res = await ctx.get("/v1/search?q=impozit");
    expect(res.status()).toBe(503);
    expect(ErrorBody.parse(await res.json()).error).toBe("SEARCH_DISABLED");
    expect((await ctx.get("/v1/codes/search?q=impozit")).status()).toBe(200);
  } finally {
    await ctx.dispose();
  }
});

test("admin routes that queue work are 503 QUEUES_DISABLED without Redis", async ({ playwright }) => {
  const token = TEST_ENV.ADMIN_API_TOKEN;
  test.skip(!token, "ADMIN_API_TOKEN is not set in .env");
  const ctx = await playwright.request.newContext({ baseURL: offURL, extraHTTPHeaders: { authorization: `Bearer ${token}` } });
  try {
    const res = await ctx.post("/v1/admin/sync", { data: { query: { title: "Codul fiscal" }, maxPages: 1 } });
    expect(res.status()).toBe(503);
    expect(ErrorBody.parse(await res.json()).error).toBe("QUEUES_DISABLED");
  } finally {
    await ctx.dispose();
  }
});

test.describe("cron routes", () => {
  test("are 503 CRON_DISABLED where no CRON_SECRET is set", async ({ request }) => {
    const res = await request.get("/v1/cron/freshness", { headers: auth });
    expect(res.status()).toBe(503);
    expect(ErrorBody.parse(await res.json()).error).toBe("CRON_DISABLED");
  });

  test("refuse a missing or wrong secret, and unknown tasks", async ({ playwright }) => {
    const ctx = await playwright.request.newContext({ baseURL: offURL });
    try {
      expect((await ctx.get("/v1/cron/freshness")).status()).toBe(401);
      expect((await ctx.get("/v1/cron/freshness", { headers: { authorization: `Bearer ${TEST_CRON_SECRET}x` } })).status()).toBe(401);
      const unknown = await ctx.get("/v1/cron/nope", { headers: auth });
      expect(unknown.status()).toBe(404);
      expect(ErrorBody.parse(await unknown.json()).error).toBe("CRON_TASK_NOT_FOUND");
    } finally {
      await ctx.dispose();
    }
  });

  test("freshness (database only) runs at any hour", async ({ playwright }) => {
    const ctx = await playwright.request.newContext({ baseURL: offURL });
    try {
      const res = await ctx.get("/v1/cron/freshness", { headers: auth });
      expect(res.status()).toBe(200);
      const body = (await res.json()) as { task: string; ran: boolean; result: { flagged: number } };
      expect(body.task).toBe("freshness");
      expect(body.ran).toBe(true);
      expect(typeof body.result.flagged).toBe("number");
    } finally {
      await ctx.dispose();
    }
  });

  test("source jobs run only at their Romanian hours (never contacts a source here)", async ({ playwright }) => {
    // At 6, 10, 14 or 18 this call would fetch legislatie.just.ro: skip rather than reach out from a test.
    test.skip([6, 10, 14, 18].includes(bucharestHour()), "inside a sync hour");
    const ctx = await playwright.request.newContext({ baseURL: offURL });
    try {
      const res = await ctx.get("/v1/cron/consolidated-sync", { headers: auth });
      expect(res.status()).toBe(200);
      expect(await res.json()).toMatchObject({ task: "consolidated-sync", ran: false, reason: "outside-hours", hours: [6, 10, 14, 18] });
    } finally {
      await ctx.dispose();
    }
  });
});

test("the web server's token skips the per-IP limit (120 a minute)", async ({ playwright }) => {
  const ctx = await playwright.request.newContext({ baseURL: offURL, extraHTTPHeaders: { "x-lege-web-token": TEST_WEB_TOKEN } });
  try {
    const statuses = new Set<number>();
    for (let i = 0; i < 130; i += 1) statuses.add((await ctx.get("/v1/codes")).status());
    expect([...statuses]).toEqual([200]);
  } finally {
    await ctx.dispose();
  }
  // Without it the same burst is limited. Last test of the last file: the limit it leaves does not disturb others.
  const plain = await playwright.request.newContext({ baseURL: offURL });
  try {
    let limited = false;
    for (let i = 0; i < 130 && !limited; i += 1) limited = (await plain.get("/v1/codes")).status() === 429;
    expect(limited).toBe(true);
  } finally {
    await plain.dispose();
  }
});

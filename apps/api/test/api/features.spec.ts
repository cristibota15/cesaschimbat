import { expect, test } from "@playwright/test";
import { FEATURES_OFF_PORT } from "../../playwright.config";
import { ErrorBody } from "./schemas";

// The server on FEATURES_OFF_PORT runs as the product does now: no accounts, no assistant, fiscal acts only.
const baseURL = `http://localhost:${FEATURES_OFF_PORT}`;
const CSRF = { "x-lege-csrf": "1" };

test("account and assistant endpoints are 404 when their feature is off", async ({ playwright }) => {
  const ctx = await playwright.request.newContext({ baseURL, extraHTTPHeaders: CSRF });
  try {
    for (const [method, path] of [
      ["post", "/v1/auth/request-link"],
      ["get", "/v1/me"],
      ["get", "/v1/me/plan"],
      ["post", "/v1/assistant/ask"],
    ] as const) {
      const res = method === "get" ? await ctx.get(path) : await ctx.post(path, { data: {} });
      expect(res.status(), path).toBe(404);
      expect(ErrorBody.parse(await res.json()).error, path).toBe("FEATURE_DISABLED");
    }
    // The public reading endpoints stay up.
    expect((await ctx.get("/v1/codes")).status()).toBe(200);
    // The catalogue holds only fiscal acts: the seeded Codul muncii is left out.
    const acts = (await (await ctx.get("/v1/acts")).json()) as { total: number };
    expect(acts.total).toBe(0);
  } finally {
    await ctx.dispose();
  }
});

import { DERIVATION_VERSION } from "@lege/core";
import { expect, test, type APIResponse } from "@playwright/test";
import { ActDetail, ActList, ArticleResponse, ErrorBody, HealthResponse, VersionDetail, VersionsList } from "./schemas";

const json = async (r: APIResponse) => (await r.json()) as unknown;

test("GET /health is ready and matches schema", async ({ request }) => {
  const res = await request.get("/health");
  expect(res.status()).toBe(200);
  const body = HealthResponse.parse(await json(res));
  expect(body.status).toBe("ok");
});

test("GET /health/live", async ({ request }) => {
  const res = await request.get("/health/live");
  expect(res.status()).toBe(200);
  expect(await json(res)).toEqual({ status: "ok" });
});

test.describe("list", () => {
  test("default paging", async ({ request }) => {
    const res = await request.get("/v1/acts");
    expect(res.status()).toBe(200);
    const body = ActList.parse(await json(res));
    expect(body.page).toBe(1);
    expect(body.pageSize).toBe(20);
    expect(body.total).toBeGreaterThanOrEqual(10);
    expect(body.items.length).toBe(Math.min(20, body.total));
  });

  test("pagination returns disjoint pages with a stable total", async ({ request }) => {
    const p1 = ActList.parse(await json(await request.get("/v1/acts?pageSize=2&page=1")));
    const p2 = ActList.parse(await json(await request.get("/v1/acts?pageSize=2&page=2")));
    expect(p1.items).toHaveLength(2);
    expect(p2.items).toHaveLength(2);
    const ids1 = p1.items.map((a) => a.id);
    expect(p2.items.some((a) => ids1.includes(a.id))).toBe(false);
    expect(p1.total).toBe(p2.total);
    expect(p2.page).toBe(2);
  });

  test("type filter returns only matching types", async ({ request }) => {
    const body = ActList.parse(await json(await request.get("/v1/acts?type=COD&pageSize=100")));
    expect(body.total).toBeGreaterThan(0);
    expect(body.items.every((a) => a.actType === "COD")).toBe(true);
  });

  test("year filter returns only that year", async ({ request }) => {
    const all = ActList.parse(await json(await request.get("/v1/acts?pageSize=100")));
    const year = all.items.find((a) => a.actYear !== null)?.actYear;
    expect(year).toBeTruthy();
    const body = ActList.parse(await json(await request.get(`/v1/acts?year=${year}&pageSize=100`)));
    expect(body.total).toBeGreaterThan(0);
    expect(body.items.every((a) => a.actYear === year)).toBe(true);
  });

  test("q matches titles case-insensitively", async ({ request }) => {
    const body = ActList.parse(await json(await request.get("/v1/acts?q=MUNCII&pageSize=100")));
    expect(body.total).toBeGreaterThan(0);
    expect(body.items.every((a) => a.title.toLowerCase().includes("muncii"))).toBe(true);
  });

  for (const [name, qs] of [["pageSize too large", "pageSize=1000"], ["unknown type", "type=XYZ"], ["page zero", "page=0"]] as const) {
    test(`rejects ${name}`, async ({ request }) => {
      const res = await request.get(`/v1/acts?${qs}`);
      expect(res.status()).toBe(400);
      expect(ErrorBody.parse(await json(res)).error).toBe("VALIDATION_FAILED");
    });
  }
});

test.describe("act detail", () => {
  test("by slug and by id return the same act", async ({ request }) => {
    const list = ActList.parse(await json(await request.get("/v1/acts?pageSize=1")));
    const first = list.items[0]!;
    const bySlug = ActDetail.parse(await json(await request.get(`/v1/acts/${first.slug}`)));
    const byId = ActDetail.parse(await json(await request.get(`/v1/acts/${first.id}`)));
    expect(bySlug.id).toBe(first.id);
    expect(byId.id).toBe(first.id);
    expect(byId.slug).toBe(bySlug.slug);
  });

  test("unknown slug is 404 ACT_NOT_FOUND", async ({ request }) => {
    const res = await request.get("/v1/acts/does-not-exist-xyz");
    expect(res.status()).toBe(404);
    expect(ErrorBody.parse(await json(res)).error).toBe("ACT_NOT_FOUND");
  });

  test("an act with its own text has no text record", async ({ request }) => {
    const list = ActList.parse(await json(await request.get("/v1/acts?pageSize=100")));
    const code = list.items.find((a) => a.sourceUrl?.endsWith("/128647"));
    const act = ActDetail.parse(await json(await request.get(`/v1/acts/${code!.slug}`)));
    expect(act.textRecord).toBeNull();
  });

  test.describe("republished Codul muncii (source id 128647)", () => {
    let slug = "";
    test.beforeAll(async ({ playwright }) => {
      const ctx = await playwright.request.newContext({ baseURL: process.env["API_BASE_URL"] ?? "http://localhost:4100" });
      const list = ActList.parse(await json(await ctx.get("/v1/acts?pageSize=100")));
      const act = list.items.find((a) => a.sourceUrl?.endsWith("/128647"));
      expect(act, "seeded act 128647").toBeTruthy();
      slug = act!.slug;
      await ctx.dispose();
    });

    test("detail", async ({ request }) => {
      const act = ActDetail.parse(await json(await request.get(`/v1/acts/${slug}`)));
      expect(act.currentVersion?.kind).toBe("REPUBLICATION");
      expect(act.currentVersion?.tableOfContents.map((t) => t.articleKey)).toContain("17");
      expect(act.entryIntoForceDate).toBeNull();
      expect(["PENDING", "REQUIRES_REVIEW"]).toContain(act.validationStatus);
      expect(act.requiresWarning).toBe(true);
      expect(act.isIndexable).toBe(false);
      expect(act.versionCount).toBe(1);
    });

    test("detail reports the derivation that produced it", async ({ request }) => {
      const act = ActDetail.parse(await json(await request.get(`/v1/acts/${slug}`)));
      expect(act.currentVersion?.derivation?.parserVersion).toBe(DERIVATION_VERSION);
    });

    test("article 17 has content and a separate heading", async ({ request }) => {
      const res = await request.get(`/v1/acts/${slug}/articles/17`);
      expect(res.status()).toBe(200);
      const body = ArticleResponse.parse(await json(res));
      expect(body.articleKey).toBe("17");
      expect(body.heading).toBe("Articolul 17");
      expect(body.content.length).toBeGreaterThan(0);
      expect(body.content).not.toContain("Articolul");
    });

    test("unknown article is 404 ARTICLE_NOT_FOUND", async ({ request }) => {
      const res = await request.get(`/v1/acts/${slug}/articles/99999`);
      expect(res.status()).toBe(404);
      expect(ErrorBody.parse(await json(res)).error).toBe("ARTICLE_NOT_FOUND");
    });

    test("versions list has one item", async ({ request }) => {
      const body = VersionsList.parse(await json(await request.get(`/v1/acts/${slug}/versions`)));
      expect(body.items).toHaveLength(1);
      expect(body.items[0]?.sequence).toBe(1);
    });

    test("version 1 is current with content", async ({ request }) => {
      const body = VersionDetail.parse(await json(await request.get(`/v1/acts/${slug}/versions/1`)));
      expect(body.normalizedContent.length).toBeGreaterThan(0);
      expect(body.isCurrent).toBe(true);
    });

    test("version 2 is 404 VERSION_NOT_FOUND", async ({ request }) => {
      const res = await request.get(`/v1/acts/${slug}/versions/2`);
      expect(res.status()).toBe(404);
      expect(ErrorBody.parse(await json(res)).error).toBe("VERSION_NOT_FOUND");
    });
  });
});

test("security headers are set and x-powered-by is absent", async ({ request }) => {
  const res = await request.get("/v1/acts?pageSize=1");
  expect(res.headers()["x-content-type-options"]).toBe("nosniff");
  expect(res.headers()["x-powered-by"]).toBeUndefined();
});

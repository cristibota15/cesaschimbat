import { randomUUID } from "node:crypto";
import { expect, test, type APIRequestContext, type PlaywrightWorkerArgs } from "@playwright/test";
import pg from "pg";
import { TEST_DATABASE_URL } from "../../playwright.config";
import { ArticleResponse, AskResponse, AssistantHistory, ErrorBody, MyPlanResponse, RequestLinkResponse, UserResponse } from "./schemas";

// The assistant endpoint is throttled to 10 calls a minute per IP: this file makes at most 8.
const baseURL = process.env["API_BASE_URL"] ?? "http://localhost:4100";
const CSRF = { "x-lege-csrf": "1" };
const squash = (s: string) => s.normalize("NFC").replace(/\s+/g, " ").trim();

let db: pg.Client;
let ctx: APIRequestContext;
let userId = "";

test.describe.configure({ mode: "serial" });

test.beforeAll(async ({ playwright }: { playwright: PlaywrightWorkerArgs["playwright"] }) => {
  db = new pg.Client({ connectionString: TEST_DATABASE_URL });
  await db.connect();
  ctx = await playwright.request.newContext({ baseURL, extraHTTPHeaders: CSRF });
  const link = await ctx.post("/v1/auth/request-link", { data: { email: `pw-${randomUUID()}@example.test` } });
  const token = new URL(RequestLinkResponse.parse(await link.json()).devLink!).searchParams.get("token")!;
  const res = await ctx.post("/v1/auth/verify", { data: { token } });
  userId = UserResponse.parse(await res.json()).user.id;
});

test.afterAll(async () => {
  await ctx.dispose();
  await db.end();
});

const ask = (question: string) => ctx.post("/v1/assistant/ask", { data: { question } });

test("unauthenticated ask and history are 401", async ({ playwright }) => {
  const anon = await playwright.request.newContext({ baseURL, extraHTTPHeaders: CSRF });
  const res = await anon.post("/v1/assistant/ask", { data: { question: "Ce este concediul de odihnă?" } });
  expect(res.status()).toBe(401);
  expect(await res.json()).toEqual({ error: "NOT_SIGNED_IN" });
  expect((await anon.get("/v1/assistant/history")).status()).toBe(401);
  await anon.dispose();
});

test("validation: too short question and unknown key are 400", async () => {
  const short = await ask("abc");
  expect(short.status()).toBe(400);
  expect(ErrorBody.parse(await short.json()).error).toBe("VALIDATION_FAILED");
  const extra = await ctx.post("/v1/assistant/ask", { data: { question: "Ce este concediul de odihnă?", bogus: 1 } });
  expect(extra.status()).toBe(400);
  expect(ErrorBody.parse(await extra.json()).error).toBe("VALIDATION_FAILED");
  expect(MyPlanResponse.parse(await (await ctx.get("/v1/me/plan")).json()).usage.assistantQuestionsToday).toBe(0);
});

test("an answered question cites a stored article verbatim", async () => {
  const search = (await (await ctx.get("/v1/search?q=concediu%20de%20odihn%C4%83&scope=articles")).json()) as { total: number };
  expect(search.total).toBeGreaterThan(0);

  const res = await ask("Ce spune Codul muncii despre concediul de odihnă?");
  expect(res.status()).toBe(200);
  const body = AskResponse.parse(await res.json());
  expect(body.status).toBe("answered");
  expect(body.citations.length).toBeGreaterThanOrEqual(1);
  expect(body.quota).toEqual({ limit: 5, used: 1, remaining: 4 });

  for (const c of body.citations) {
    const article = ArticleResponse.parse(await (await ctx.get(`/v1/acts/${c.actSlug}/articles/${encodeURIComponent(c.articleKey)}`)).json());
    expect(squash(`${article.heading ?? ""} ${article.content}`)).toContain(squash(c.quote));
    const row = await db.query('SELECT "content" FROM "ArticleVersion" WHERE "id" = $1', [c.articleVersionId]);
    expect(squash(row.rows[0].content)).toContain(squash(c.quote));
  }
});

test("a misquoted answer is withheld with no citations", async () => {
  const res = await ask("Ce spune Codul muncii despre concediul de odihnă? CITARE_FALSA");
  expect(res.status()).toBe(200);
  const body = AskResponse.parse(await res.json());
  expect(body.status).toBe("withheld");
  expect(body.citations).toEqual([]);
  expect(body.quota).toEqual({ limit: 5, used: 2, remaining: 3 });
});

test("history lists the questions, newest first", async () => {
  const body = AssistantHistory.parse(await (await ctx.get("/v1/assistant/history")).json());
  expect(body.items.map((i) => i.status)).toEqual(["withheld", "answered"]);
  expect(body.items[0]!.question).toContain("CITARE_FALSA");
  expect(body.items[0]!.citations).toEqual([]);
  expect(body.items[1]!.citations.length).toBeGreaterThanOrEqual(1);
});

test("the daily quota is enforced and shown in /v1/me/plan", async () => {
  for (let i = 0; i < 3; i++) {
    await db.query(`INSERT INTO "AIConversation" ("id", "userId", "title", "messages", "updatedAt") VALUES (gen_random_uuid(), $1, 'seed', '[]'::jsonb, now())`, [userId]);
  }
  const plan = MyPlanResponse.parse(await (await ctx.get("/v1/me/plan")).json());
  expect(plan.usage.assistantQuestionsToday).toBe(5);

  const res = await ask("Ce spune Codul muncii despre concediul de odihnă?");
  expect(res.status()).toBe(429);
  expect(await res.json()).toMatchObject({ error: "QUOTA_EXCEEDED", limit: 5, plan: "free" });
  expect(MyPlanResponse.parse(await (await ctx.get("/v1/me/plan")).json()).usage.assistantQuestionsToday).toBe(5);
});

import { expect, test } from "@playwright/test";
import { FEATURES_OFF_PORT, TEST_CRON_SECRET } from "../../playwright.config";

type Days = { items: Array<{ date: string; acts: number; pending: number }>; nextBefore: string | null };
type Day = { date: string; acts: Array<{ slug: string; title: string; links: Array<{ kind: string; name: string }> }>; pending: unknown[] };

test("days are listed newest first and page without gaps", async ({ request }) => {
  const all = (await (await request.get("/v1/days?limit=60")).json()) as Days;
  expect(all.items.length).toBeGreaterThan(1);
  const dates = all.items.map((d) => d.date);
  expect(dates).toEqual([...dates].sort().reverse());
  const first = (await (await request.get("/v1/days?limit=1")).json()) as Days;
  expect(first.nextBefore).toBe(dates[0]);
  const second = (await (await request.get(`/v1/days?limit=1&before=${first.nextBefore}`)).json()) as Days;
  expect(second.items[0]!.date).toBe(dates[1]);
});

test("a day has as many acts as the list says", async ({ request }) => {
  const [d] = ((await (await request.get("/v1/days")).json()) as Days).items;
  const day = (await (await request.get(`/v1/days/${d!.date}`)).json()) as Day;
  expect(day.acts).toHaveLength(d!.acts);
  expect(day.pending).toHaveLength(d!.pending);
});

test("unknown, uncovered and invalid days", async ({ request }) => {
  expect((await request.get("/v1/days/2001-01-01")).status()).toBe(404);
  expect((await request.get("/v1/days/1999-01-01")).status()).toBe(404);
  expect((await request.get("/v1/days/ieri")).status()).toBe(400);
});

test("the daily import does nothing until it is switched on", async ({ request }) => {
  const r = await request.get(`http://localhost:${FEATURES_OFF_PORT}/v1/cron/daily-acts?force=1`, { headers: { authorization: `Bearer ${TEST_CRON_SECRET}` } });
  expect(await r.json()).toMatchObject({ ran: false, reason: "disabled" });
});

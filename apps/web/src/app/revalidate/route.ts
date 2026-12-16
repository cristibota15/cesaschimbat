import { timingSafeEqual } from "node:crypto";
import { revalidateTag } from "next/cache";
import { API_CACHE_TAG } from "@/lib/api";

/**
 * Called by the API's cron routes after a sync (apps/api/src/cron.controller.ts):
 * expires every cached API answer, so a new version of a code shows at once
 * instead of within REVALIDATE_SECONDS. Needs REVALIDATE_SECRET on both sides.
 */
export async function POST(request: Request): Promise<Response> {
  const secret = process.env.REVALIDATE_SECRET ?? "";
  if (!secret) return Response.json({ error: "REVALIDATE_DISABLED" }, { status: 503 });
  const expected = Buffer.from(`Bearer ${secret}`);
  const sent = Buffer.from(request.headers.get("authorization") ?? "");
  if (sent.length !== expected.length || !timingSafeEqual(sent, expected)) {
    return Response.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  revalidateTag(API_CACHE_TAG, { expire: 0 });
  return Response.json({ revalidated: true, at: new Date().toISOString() });
}

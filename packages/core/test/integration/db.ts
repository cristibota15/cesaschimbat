import { createPrismaClient, type Db } from "@lege/db";
import { parseSearchResponse } from "../../src/providers/just-ro/soap-parser.js";
import { SourceError } from "../../src/http/errors.js";
import type { LegislativeProvider, ProviderCapability, SearchPage, SearchQuery } from "../../src/providers/types.js";

export function testDb(): Db {
  const url = process.env["TEST_DATABASE_URL"] ?? "postgresql://lege:lege_dev_password@localhost:5433/lege_test";
  if (!new URL(url).pathname.endsWith("_test")) throw new Error("Not a test database");
  return createPrismaClient(url);
}

/** TRUNCATE bypasses the row-level append-only triggers; only acceptable in tests. */
export async function resetDb(db: Db): Promise<void> {
  const tables = await db.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} CASCADE`);
}

/**
 * TEST-ONLY provider that claims to be authoritative so that the VERIFIED
 * code paths can be exercised. Responses are scripted per call.
 */
export class ScriptedAuthoritativeProvider implements LegislativeProvider {
  readonly code = "test:authoritative";
  readonly name = "Scripted authoritative test source";
  readonly baseUrl = "test://";
  readonly authoritative = true;
  readonly capabilities: ReadonlySet<ProviderCapability> = new Set(["search", "search.fullText"]);
  readonly pageSize = 10;
  calls: Array<{ query: SearchQuery; page: number }> = [];

  constructor(public respond: (query: SearchQuery, page: number, call: number) => string | Error) {}

  async searchPage(query: SearchQuery, page: number): Promise<SearchPage> {
    this.calls.push({ query, page });
    const r = this.respond(query, page, this.calls.length);
    if (r instanceof Error) throw r;
    const raw = { body: r, httpStatus: 200, contentType: "text/xml", fetchedAt: new Date(), requestSummary: { query, page } };
    try {
      const { records, failures } = parseSearchResponse(r);
      return { page, records, failures, raw, isLastPage: records.length + failures.length < this.pageSize };
    } catch (err) {
      if (err instanceof SourceError) err.rawPayload = raw;
      throw err;
    }
  }

  async checkAvailability() {
    return { status: "AVAILABLE" as const, detail: "test", checkedAt: new Date(), latencyMs: 0 };
  }
}

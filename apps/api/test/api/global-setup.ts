import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { configureSearchIndexes, createImportJob, FixtureSoapProvider, runSearchImport, searchIndexNames, syncSearchIndex } from "@lege/core";
import { createPrismaClient } from "@lege/db";
import { Meilisearch } from "meilisearch";
import pg from "pg";
import { TEST_ENV } from "../../playwright.config";

const ADMIN_URL = "postgresql://lege:lege_dev_password@localhost:5433/lege";
const TEST_URL = "postgresql://lege:lege_dev_password@localhost:5433/lege_test";
export const FIXTURE_CODE = "fixture:just-ro-2026-12-06";
const FIXTURE = resolve(__dirname, "../../../../packages/core/test/fixtures/just-ro/2026-12-06/search_title_codul_muncii_p1.xml");

export default async function globalSetup(): Promise<void> {
  const client = new pg.Client({ connectionString: ADMIN_URL });
  await client.connect();
  const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = 'lege_test'");
  if (exists.rowCount === 0) await client.query('CREATE DATABASE "lege_test"');
  await client.end();

  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
    cwd: resolve(__dirname, "../../../../packages/db"),
    env: { ...process.env, DATABASE_URL: TEST_URL },
    stdio: "pipe",
  });

  const db = createPrismaClient(TEST_URL);
  try {
    const tables = await db.$queryRaw<Array<{ tablename: string }>>`
      SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} CASCADE`);

    const body = readFileSync(FIXTURE, "utf8");
    const provider = new FixtureSoapProvider(FIXTURE_CODE, "Captured official responses (fixture)", [{ body }]);
    const query = { title: "codul muncii" };
    const importJobId = await createImportJob(db, provider, { kind: "MANUAL", params: { query, maxPages: 1 }, triggeredBy: "playwright-seed" });
    const summary = await runSearchImport({ db, provider, importJobId, query, maxPages: 1 });
    if (summary.status !== "SUCCEEDED") throw new Error(`Seed import ended as ${summary.status}`);

    // Tests search their own indexes, rebuilt from the seeded database.
    const search = new Meilisearch({ host: TEST_ENV.MEILI_URL, apiKey: TEST_ENV.MEILI_MASTER_KEY });
    const names = searchIndexNames(TEST_ENV.MEILI_INDEX_PREFIX);
    for (const name of [names.acts, names.articles]) {
      await search.deleteIndex(name).waitTask({ timeout: 60_000 });
    }
    await configureSearchIndexes(search, TEST_ENV.MEILI_INDEX_PREFIX);
    await syncSearchIndex(db, search, { all: true, prefix: TEST_ENV.MEILI_INDEX_PREFIX });
  } finally {
    await db.$disconnect();
  }
}

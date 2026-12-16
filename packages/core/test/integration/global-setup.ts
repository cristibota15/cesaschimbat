import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import pg from "pg";

/** Creates (if needed) and migrates a dedicated test database. Never touches the dev database. */
export default async function setup(): Promise<void> {
  const adminUrl = process.env["TEST_DATABASE_ADMIN_URL"] ?? "postgresql://lege:lege_dev_password@localhost:5433/lege";
  const testUrl = process.env["TEST_DATABASE_URL"] ?? "postgresql://lege:lege_dev_password@localhost:5433/lege_test";
  const dbName = new URL(testUrl).pathname.slice(1);
  if (!/^[a-z_][a-z0-9_]*_test$/.test(dbName)) {
    throw new Error(`Refusing to use "${dbName}" as a test database: name must end in _test`);
  }

  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  const exists = await client.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
  if (exists.rowCount === 0) {
    await client.query(`CREATE DATABASE "${dbName}"`);
  }
  await client.end();

  const dbPackage = resolve(__dirname, "../../../db");
  execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
    cwd: dbPackage,
    env: { ...process.env, DATABASE_URL: testUrl },
    stdio: "pipe",
  });
  process.env["TEST_DATABASE_URL"] = testUrl;
}

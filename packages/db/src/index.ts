import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";

export * from "./generated/prisma/client.js";

export type Db = PrismaClient;

export interface PrismaClientOptions {
  /** Most connections the pool opens. Keep it low (1–3) for serverless functions behind a pooler such as Supabase's. */
  poolMax?: number;
}

export function createPrismaClient(databaseUrl: string = requireDatabaseUrl(), options: PrismaClientOptions = {}): PrismaClient {
  const adapter = new PrismaPg({ connectionString: databaseUrl, ...(options.poolMax ? { max: options.poolMax } : {}) });
  return new PrismaClient({ adapter });
}

function requireDatabaseUrl(): string {
  const url = process.env["DATABASE_URL"];
  if (!url) {
    throw new Error("DATABASE_URL is not set");
  }
  return url;
}

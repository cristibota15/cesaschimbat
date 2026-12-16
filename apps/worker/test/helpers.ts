import { createPrismaClient, type Db } from "@lege/db";
import type { Logger } from "@lege/core";

export const TEST_DB_URL = process.env["TEST_DATABASE_URL"] ?? "postgresql://lege:lege_dev_password@localhost:5433/lege_test";
export const TEST_REDIS_URL = process.env["TEST_REDIS_URL"] ?? "redis://localhost:6379";

export function testDb(): Db {
  if (!new URL(TEST_DB_URL).pathname.endsWith("_test")) throw new Error("Not a test database");
  return createPrismaClient(TEST_DB_URL);
}

export async function resetDb(db: Db): Promise<void> {
  const tables = await db.$queryRaw<Array<{ tablename: string }>>`
    SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
  await db.$executeRawUnsafe(`TRUNCATE ${tables.map((t) => `"${t.tablename}"`).join(", ")} CASCADE`);
}

export const stubLogger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
} as unknown as Logger;

export interface SyntheticLegi {
  DataVigoare?: string | null;
  Emitent?: string | null;
  LinkHtml?: string | null;
  Numar?: string | null;
  Publicatie?: string | null;
  Text?: string | null;
  TipAct?: string | null;
  Titlu?: string | null;
}

const esc = (v: string) => v.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** SYNTHETIC response in the documented shape; invented data, not legislation. */
export function syntheticSearchResponse(records: SyntheticLegi[]): string {
  const keys = ["DataVigoare", "Emitent", "LinkHtml", "Numar", "Publicatie", "Text", "TipAct", "Titlu"] as const;
  const legi = records
    .map((r) => `<a:Legi>${keys.map((k) => (r[k] == null ? "" : `<a:${k}>${esc(r[k])}</a:${k}>`)).join("")}</a:Legi>`)
    .join("");
  return (
    '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body>' +
    '<SearchResponse xmlns="http://tempuri.org/"><SearchResult xmlns:a="http://schemas.datacontract.org/2004/07/FreeWebService" xmlns:i="http://www.w3.org/2001/XMLSchema-instance">' +
    legi +
    "</SearchResult></SearchResponse></s:Body></s:Envelope>"
  );
}

/** SYNTHETIC act with two articles; "TEST" in the title. */
export function syntheticAct(id: number): SyntheticLegi {
  return {
    DataVigoare: "2020-03-10",
    Emitent: "Parlamentul",
    LinkHtml: `http://legislatie.just.ro/Public/DetaliiDocument/${id}`,
    Numar: String(id % 1000),
    Publicatie: "Monitorul Oficial",
    TipAct: "LEGE",
    Titlu: ` LEGE nr. ${id % 1000} din 2 martie 2020  privind un act de TEST sintetic      EMITENT      Parlamentul       PUBLICAT ÎN \n Monitorul Oficial nr. 180 din 05 martie 2020     `,
    Text: ` LEGE nr. ${id % 1000} din 2 martie 2020  privind un act de TEST sintetic   \n\t + \n  Articolul 1      Prima prevedere de test.  \n\t + \n  Articolul 2       (1)     Primul alineat de test.    (2)     Al doilea alineat de test.   `,
  };
}

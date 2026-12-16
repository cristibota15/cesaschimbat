import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createPrismaClient } from "./index.js";

// Same rule as prisma.config.ts: an explicit DATABASE_URL wins, else the root .env.
const rootEnv = resolve(__dirname, "../../../.env");
if (!process.env["DATABASE_URL"] && existsSync(rootEnv)) {
  process.loadEnvFile(rootEnv);
}

/**
 * Registers legislative sources. Contains no legislation: acts are only ever
 * created by ingestion from a source, with their raw responses kept.
 */
async function main(): Promise<void> {
  const db = createPrismaClient();
  const sources = [
    {
      code: "just-ro-soap",
      name: "Portal Legislativ (Ministerul Justiției) — FreeWebService SOAP",
      baseUrl: "https://legislatie.just.ro",
      authoritative: true,
      reuseTermsNote:
        "Termeni și Condiții (read 2026-12-06): texts are informative; only the Monitorul Oficial print is authentic; consolidated versions are unofficial; reuse of legal texts permitted (Legea 8/1996). No API volume terms published. Confirm volume with the operator before bulk ingestion.",
    },
  ];
  for (const s of sources) {
    // Never overwrite an operator's reuseTermsConfirmedAt decision.
    await db.legislativeSource.upsert({
      where: { code: s.code },
      create: s,
      update: { name: s.name, baseUrl: s.baseUrl, authoritative: s.authoritative, reuseTermsNote: s.reuseTermsNote },
    });
  }
  console.log(`Seeded ${sources.length} source(s)`);
  await db.$disconnect();
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});

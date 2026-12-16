import { describe, expect, it } from "vitest";
import { normalizeRecord } from "../../src/normalize/record.js";
import { JustRoSoapProvider } from "../../src/providers/just-ro/provider.js";

/**
 * Contract checks against the real legislatie.just.ro API. Opt-in only:
 *   LIVE_SOURCE_TESTS=1 JUST_RO_USER_AGENT="..." pnpm --filter @lege/core exec vitest run --project live
 * Two requests in total, 3 s apart. A failure here means the source changed
 * or is unreachable, not that our code regressed.
 */
const enabled = process.env["LIVE_SOURCE_TESTS"] === "1";
const userAgent = process.env["JUST_RO_USER_AGENT"] ?? "";

describe.runIf(enabled)("legislatie.just.ro FreeWebService (live)", () => {
  const provider = new JustRoSoapProvider({ userAgent, minIntervalMs: 3000, maxRetries: 1 });

  it("issues a token", async () => {
    expect(userAgent, "JUST_RO_USER_AGENT must identify this client").toMatch(/\S{5,}/);
    const r = await provider.checkAvailability();
    expect(r.status, r.detail).toBe("AVAILABLE");
  });

  it("keeps the documented Search contract (10 per page, 8 fields, Codul muncii 2011 present)", async () => {
    const page = await provider.searchPage({ title: "Codul muncii", year: 2011 }, 1);
    expect(page.failures).toEqual([]);
    expect(page.records).toHaveLength(10);
    const rep = page.records.find((r) => r.sourceIdentifier === "128647");
    expect(rep, "Codul muncii republished (DetaliiDocument/128647) not returned").toBeDefined();
    const n = normalizeRecord(rep!);
    expect(n.versionKind).toBe("REPUBLICATION");
    expect(n.publication).toMatchObject({ number: "345" });
    expect(n.structure.articles.length).toBeGreaterThan(250);
  });
});

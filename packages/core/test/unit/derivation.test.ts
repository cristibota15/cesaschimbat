import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  DERIVATION_VERSION,
  deriveRecord,
  diffDerivations,
  isEmptyChange,
  parseLegiFragment,
  parseSearchResponse,
  type SourceActRecord,
} from "../../src/index.js";
import { FIXTURE_DIR, readFixture, syntheticAct, syntheticSearchResponse } from "../helpers.js";

const REAL_RESPONSES = [
  "just-ro/2026-12-06/search_number53_year2003_p1.xml",
  "just-ro/2026-12-06/search_number53_year2003_p2.xml",
  "just-ro/2026-12-06/search_title_codul_muncii_p1.xml",
  "third-party/ro-eli-mcp/search_2018_190.xml",
];
const NOW = new Date("2026-12-06T12:00:00Z");

function realRecords(): SourceActRecord[] {
  return REAL_RESPONSES.flatMap((f) => parseSearchResponse(readFixture(f)).records);
}

describe("parseLegiFragment", () => {
  it("reads every stored fragment of the real responses back into the identical record", () => {
    const records = realRecords();
    expect(records.length).toBeGreaterThanOrEqual(30);
    for (const r of records) {
      expect(parseLegiFragment(r.rawFragment)).toEqual(r);
    }
  });

  it("rejects a fragment that is not a Legi element", () => {
    expect(() => parseLegiFragment("<a:Other>x</a:Other>")).toThrow(/not a Legi element/);
  });

  it("rejects a fragment missing required fields, like the search parser", () => {
    const xml = syntheticSearchResponse([{ ...syntheticAct(1), Titlu: "" }]);
    const fragment = /<a:Legi>[\s\S]*?<\/a:Legi>/.exec(xml)![0];
    expect(() => parseLegiFragment(fragment)).toThrow(/Missing required field\(s\): Titlu/);
  });
});

describe("deriveRecord", () => {
  it("is deterministic", () => {
    for (const r of realRecords()) {
      expect(deriveRecord(r, { authoritative: true, now: NOW }).outputHash).toBe(
        deriveRecord(r, { authoritative: true, now: NOW }).outputHash,
      );
    }
  });

  it("depends on source authority, because status is part of the output", () => {
    const r = realRecords().find((x) => x.rawActType === "CODUL MUNCII")!;
    const a = deriveRecord(r, { authoritative: true, now: NOW });
    const b = deriveRecord(r, { authoritative: false, now: NOW });
    expect(a.status).toBe("VERIFIED");
    expect(b.status).toBe("PENDING");
    expect(a.outputHash).not.toBe(b.outputHash);
  });
});

describe("diffDerivations", () => {
  const r = () => deriveRecord(realRecords().find((x) => x.rawActType === "CODUL MUNCII")!, { authoritative: true, now: NOW });

  it("reports nothing when the stored derivation matches", () => {
    const d = r();
    const change = diffDerivations(
      {
        articles: d.output.articles,
        status: d.status,
        act: d.output.act,
        validFrom: d.output.version.validFrom,
        issueCodes: d.output.issues.map((i) => i.ruleCode),
      },
      d.output,
    );
    expect(isEmptyChange(change)).toBe(true);
  });

  it("reports added, removed and changed articles, status, metadata and issue codes", () => {
    const d = r();
    const [first, second, ...rest] = d.output.articles;
    const change = diffDerivations(
      {
        articles: [{ ...first!, contentHash: "0".repeat(64) }, ...rest, { key: "999", heading: "Articolul 999", contentHash: "x", position: 999 }],
        status: "FAILED_VALIDATION",
        act: { ...d.output.act, actYear: 1999 },
        validFrom: null,
        issueCodes: ["STRUCTURE_DUPLICATE_ARTICLE"],
      },
      d.output,
    );
    expect(change.changedArticles).toEqual([first!.key]);
    expect(change.addedArticles).toEqual([second!.key]);
    expect(change.removedArticles).toEqual(["999"]);
    expect(change.statusBefore).toBe("FAILED_VALIDATION");
    expect(change.statusAfter).toBe("VERIFIED");
    expect(change.metadata).toEqual({ actYear: [1999, d.output.act.actYear] });
    expect(change.validFrom).toEqual([null, d.output.version.validFrom]);
    expect(change.issuesRemoved).toEqual(["STRUCTURE_DUPLICATE_ARTICLE"]);
  });

  it("ignores metadata fields a legacy derivation does not know", () => {
    const d = r();
    const change = diffDerivations(
      { articles: d.output.articles, status: d.status, act: { title: d.output.act.title }, validFrom: d.output.version.validFrom, issueCodes: d.output.issues.map((i) => i.ruleCode) },
      d.output,
    );
    expect(change.metadata).toEqual({});
  });
});

/**
 * Golden output for the real captured records. If this fails, the parser,
 * normalizer or validation rules now produce different data for real records:
 *   1. check the difference is intended,
 *   2. bump DERIVATION_VERSION in src/derive/derive.ts,
 *   3. run: UPDATE_DERIVATION_GOLDEN=1 pnpm --filter @lege/core test
 * Stored derivations are then rebuilt by the reprocess job.
 */
describe("derivation golden output", () => {
  const goldenPath = resolve(FIXTURE_DIR, "derivation-golden.json");

  it("matches the stored output for DERIVATION_VERSION", () => {
    const outputs: Record<string, string> = {};
    for (const r of realRecords()) {
      outputs[r.sourceIdentifier] = deriveRecord(r, { authoritative: true, now: NOW }).outputHash;
    }
    const golden = existsSync(goldenPath)
      ? (JSON.parse(readFileSync(goldenPath, "utf8")) as { derivationVersion: number; outputs: Record<string, string> })
      : null;

    if (process.env["UPDATE_DERIVATION_GOLDEN"] === "1") {
      const changed = golden && JSON.stringify(golden.outputs) !== JSON.stringify(outputs);
      if (changed && golden.derivationVersion === DERIVATION_VERSION) {
        throw new Error("Output changed but DERIVATION_VERSION was not bumped. Bump it, then update the golden file.");
      }
      writeFileSync(goldenPath, `${JSON.stringify({ derivationVersion: DERIVATION_VERSION, outputs }, null, 2)}\n`);
      return;
    }

    expect(golden, `Missing ${goldenPath}. Create it with UPDATE_DERIVATION_GOLDEN=1.`).not.toBeNull();
    expect(
      outputs,
      "Derived output for real records changed. Bump DERIVATION_VERSION and update the golden file (see comment above).",
    ).toEqual(golden!.outputs);
    expect(DERIVATION_VERSION, "DERIVATION_VERSION changed: update the golden file.").toBe(golden!.derivationVersion);
  });
});

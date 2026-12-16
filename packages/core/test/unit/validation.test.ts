import { describe, expect, it } from "vitest";
import { normalizeRecord } from "../../src/normalize/record.js";
import { parseSearchResponse } from "../../src/providers/just-ro/soap-parser.js";
import { assessChange, deriveValidationStatus, validateAct } from "../../src/validation/rules.js";
import { realSearchFixture, syntheticAct, syntheticSearchResponse } from "../helpers.js";

const now = new Date("2026-12-06T00:00:00Z");

function normalizedSynthetic(overrides: Parameters<typeof syntheticAct>[1] = {}) {
  const [rec] = parseSearchResponse(syntheticSearchResponse([syntheticAct(101, overrides)])).records;
  return normalizeRecord(rec!);
}

function codes(overrides: Parameters<typeof syntheticAct>[1] = {}) {
  return validateAct(normalizedSynthetic(overrides), { now }).map((i) => i.ruleCode);
}

describe("normalizeRecord on real records", () => {
  const records = parseSearchResponse(realSearchFixture()).records.map(normalizeRecord);

  it("repairs the Emitent field from the title and says so", () => {
    expect(records[0]!.issuingAuthority).toBe("Președintele României");
    expect(records[0]!.issuingAuthorityOrigin).toBe("field-repaired-from-title");
    expect(records[1]!.issuingAuthority).toBe("Agenția Națională de Cadastru și Publicitate Imobiliară");
  });

  it("maps types using the issuer", () => {
    expect(records.map((r) => r.actType)).toEqual(["DECRET", "ORDIN", "HOTARARE_GUVERN"]);
  });

  it("takes the year from the adoption date, not from DataVigoare", () => {
    expect(records.map((r) => r.actYear)).toEqual([2018, 2018, 2018]);
  });

  it("produces stable content hashes", () => {
    const again = parseSearchResponse(realSearchFixture()).records.map(normalizeRecord);
    expect(again.map((r) => r.contentHash)).toEqual(records.map((r) => r.contentHash));
    expect(new Set(records.map((r) => r.contentHash)).size).toBe(3);
  });

  it("raises no blocking issues on the real records", () => {
    const issues = records.map((r) => validateAct(r, { now }));
    for (const list of issues) {
      expect(list.filter((i) => i.severity === "ERROR" || i.requiresReview)).toEqual([]);
    }
    // Lost diacritics in Emitent ("Pre?edintele", "Agen?ia") are recorded even when repaired.
    expect(issues.map((list) => list.some((i) => i.ruleCode === "SOURCE_ENCODING_LOSS"))).toEqual([true, true, false]);
  });
});

describe("validateAct rules", () => {
  it("passes a clean synthetic act", () => {
    expect(codes()).toEqual([]);
  });

  it("detects a number mismatch between Numar and title", () => {
    expect(codes({ Numar: "999" })).toContain("SOURCE_NUMBER_MISMATCH");
  });

  it("detects publication before adoption", () => {
    const titlu = " LEGE nr. 101 din 2 martie 2020 privind TEST EMITENT Parlamentul PUBLICAT ÎN Monitorul Oficial nr. 1 din 01 martie 2020";
    expect(codes({ Titlu: titlu })).toContain("DATE_PUBLISHED_BEFORE_ADOPTED");
  });

  it("detects DataVigoare before publication", () => {
    expect(codes({ DataVigoare: "2020-03-01" })).toContain("DATE_EFFECTIVE_BEFORE_PUBLISHED");
  });

  it("detects an unparseable DataVigoare", () => {
    expect(codes({ DataVigoare: "10.03.2020" })).toContain("DATE_EFFECTIVE_UNPARSED");
  });

  it("detects implausible dates", () => {
    expect(codes({ DataVigoare: "2099-01-01" })).toContain("DATE_IMPLAUSIBLE");
  });

  it("detects empty text", () => {
    expect(codes({ Text: "   " })).toContain("CONTENT_EMPTY");
  });

  it("detects duplicate articles and keeps both under distinct keys", () => {
    const n = normalizedSynthetic({ Text: "Articolul 1 a\n + \nArticolul 2 b\n + \nArticolul 2 c" });
    expect(n.structure.articles.map((a) => a.key)).toEqual(["1", "2", "2#2"]);
    expect(validateAct(n, { now }).map((i) => i.ruleCode)).toContain("STRUCTURE_DUPLICATE_ARTICLE");
  });

  it("detects out-of-order articles", () => {
    expect(codes({ Text: "Articolul 1 a\n + \nArticolul 3 b\n + \nArticolul 2 c" })).toContain("STRUCTURE_ARTICLE_ORDER");
  });

  it("reads thousands separators in article numbers", () => {
    const n = normalizedSynthetic({ Text: "Articolul 1 a\n + \nArticolul 1.381 b\n + \nArticolul 1 382 c" });
    expect(n.structure.articles.map((a) => a.key)).toEqual(["1", "1381", "1382"]);
  });

  it("does not extract articles from court decisions that quote other acts", () => {
    const n = normalizedSynthetic({ TipAct: "DECIZIE", Emitent: "Înalta Curte de Casație și Justiție", Text: "Considerente\n + \nArticolul 1.381 Obiectul reparației" });
    expect(n.structure.articles).toEqual([]);
  });

  it("reports article gaps as informational only", () => {
    const issues = validateAct(normalizedSynthetic({ Text: "Articolul 1 a\n + \nArticolul 4 b" }), { now });
    const gap = issues.find((i) => i.ruleCode === "STRUCTURE_ARTICLE_GAP");
    expect(gap).toMatchObject({ severity: "INFO", requiresReview: false });
  });

  it("detects a type mismatch between TipAct and title", () => {
    expect(codes({ TipAct: "ORDIN" })).toContain("SOURCE_TYPE_MISMATCH");
  });

  it("detects unrepairable encoding loss", () => {
    expect(codes({ Emitent: "Ministerul Afacerilor Interne ?i Externe" })).toContain("SOURCE_ENCODING_LOSS");
  });
});

describe("deriveValidationStatus", () => {
  const warn = { ruleCode: "X", severity: "WARNING" as const, message: "", requiresReview: true };
  const info = { ruleCode: "Y", severity: "INFO" as const, message: "", requiresReview: false };
  const error = { ruleCode: "Z", severity: "ERROR" as const, message: "", requiresReview: true };

  it("never verifies non-authoritative data", () => {
    expect(deriveValidationStatus([], false)).toBe("PENDING");
    expect(deriveValidationStatus([], true)).toBe("VERIFIED");
  });

  it("orders error > review > ok", () => {
    expect(deriveValidationStatus([info], true)).toBe("VERIFIED");
    expect(deriveValidationStatus([warn, info], true)).toBe("REQUIRES_REVIEW");
    expect(deriveValidationStatus([warn, error], true)).toBe("FAILED_VALIDATION");
  });
});

describe("assessChange", () => {
  const before = {
    normalizedContent: "x".repeat(1000),
    articles: [
      { key: "1", contentHash: "a" },
      { key: "2", contentHash: "b" },
    ],
  };

  it("accepts an ordinary amendment", () => {
    const after = { normalizedContent: "x".repeat(1050), articles: [{ key: "1", contentHash: "a2" }, { key: "2", contentHash: "b" }, { key: "2^1", contentHash: "c" }] };
    const r = assessChange(before, after);
    expect(r).toMatchObject({ suspicious: false, changedArticles: ["1"], addedArticles: ["2^1"], removedArticles: [] });
  });

  it("flags a truncated response", () => {
    const r = assessChange(before, { normalizedContent: "x".repeat(300), articles: [{ key: "1", contentHash: "a" }] });
    expect(r.suspicious).toBe(true);
    expect(r.removedArticles).toEqual(["2"]);
    expect(r.reasons.join(" ")).toMatch(/shrank/);
  });
});

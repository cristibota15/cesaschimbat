import { describe, expect, it } from "vitest";
import { normalizeRecord } from "../../src/normalize/record.js";
import { parseSearchResponse } from "../../src/providers/just-ro/soap-parser.js";
import { validateAct } from "../../src/validation/rules.js";
import { readFixture } from "../helpers.js";

// Responses captured from the official API on 2026-12-06 (see fixtures/just-ro/2026-12-06/PROVENANCE.md).
const now = new Date("2026-12-06T12:00:00Z");
const load = (name: string) => parseSearchResponse(readFixture(`just-ro/2026-12-06/${name}`));

describe("Search number=53 year=2003, page 1", () => {
  const { records, failures } = load("search_number53_year2003_p1.xml");
  const acts = records.map(normalizeRecord);
  const byId = (id: string) => acts.find((a) => a.sourceIdentifier === id)!;

  it("parses all 10 records (the API page size cap)", () => {
    expect(failures).toEqual([]);
    expect(records).toHaveLength(10);
  });

  it("returns acts from later years too: SearchAn is not an exact-year filter", () => {
    expect(acts.map((a) => a.actYear)).toContain(2004);
  });

  it("parses the real title layout (BOM, 'EMITENT:', 'PUBLICAT ÎN:', capitals)", () => {
    const ordin = byId("41402");
    expect(ordin.title.startsWith("ORDIN nr. 53 din 22 ianuarie 2003 pentru aprobarea modelului și conținutului")).toBe(true);
    expect(ordin.title).not.toMatch(/EMITENT|\uFEFF/);
    expect(ordin.publication).toEqual({ name: "Monitorul Oficial", part: null, number: "39", date: { year: 2003, month: 1, day: 23 } });
    expect(ordin.actDate).toEqual({ year: 2003, month: 1, day: 22 });
  });

  it("restores diacritics lost in Emitent from the uppercase title section, keeping the field's casing", () => {
    expect(byId("41402").issuingAuthority).toBe("Ministerul Finanțelor Publice");
    expect(byId("41402").issuingAuthorityOrigin).toBe("field-repaired-from-title");
    expect(byId("41479").issuingAuthority).toBe("Președintele României");
  });

  it("recognises 'Articolul UNIC'", () => {
    expect(byId("41479").structure.articles.map((a) => a.key)).toEqual(["UNIC"]);
  });

  it("recognises LEGE nr. 53/2003 as a header pointing to the CODUL MUNCII record", () => {
    const lege = byId("41625");
    expect(lege.actType).toBe("LEGE");
    expect(lege.normalizedContent.length).toBeLessThan(200);
    const issues = validateAct(lege, { now });
    expect(issues.map((i) => i.ruleCode)).not.toContain("CONTENT_STUB");
    expect(issues.find((i) => i.ruleCode === "CONTENT_IN_OTHER_RECORD")).toMatchObject({
      severity: "INFO",
      requiresReview: false,
      details: { reference: "CODUL MUNCII" },
    });
  });

  it("maps every act type seen", () => {
    expect(new Set(acts.map((a) => a.actType))).toEqual(
      new Set(["ORDIN", "DECRET", "LEGE", "DECIZIE", "DECIZIE_CCR", "ORDONANTA_URGENTA", "ORDONANTA", "HOTARARE"]),
    );
  });

  it("uses DataVigoare as given, distinct from the publication date", () => {
    const lege = byId("41625");
    expect(lege.rawEffectiveDate).toBe("2003-03-01");
    expect(lege.publication?.date).toEqual({ year: 2003, month: 2, day: 5 });
  });

  it("labels texts as published, not consolidated", () => {
    expect(new Set(acts.map((a) => a.versionKind))).toEqual(new Set(["ORIGINAL"]));
  });
});

describe("Search title='Codul muncii', page 1", () => {
  const { records } = load("search_title_codul_muncii_p1.xml");
  const acts = records.map(normalizeRecord);

  it("stores the code's text as its own documents with no act number", () => {
    const codes = acts.filter((a) => a.actType === "COD");
    expect(codes.map((a) => a.sourceIdentifier).sort()).toEqual(["128647", "21570", "296", "31995", "41627"]);
    for (const c of codes) expect(c.actNumber).toBeNull();
  });

  it("detects the 2011 republication and its articles", () => {
    const rep = acts.find((a) => a.sourceIdentifier === "128647")!;
    expect(rep.versionKind).toBe("REPUBLICATION");
    expect(rep.headingType).toBe("CODUL MUNCII");
    expect(rep.actDate).toEqual({ year: 2003, month: 1, day: 24 });
    const keys = rep.structure.articles.map((a) => a.key);
    expect(keys).toContain("17");
    expect(keys.length).toBeGreaterThan(250);
  });

  it("parses publication variants: part numeral without 'Partea', and Buletinul Oficial", () => {
    const byId = (id: string) => acts.find((a) => a.sourceIdentifier === id)!;
    expect(byId("128647").publication).toEqual({ name: "Monitorul Oficial", part: "I", number: "345", date: { year: 2011, month: 5, day: 18 } });
    expect(byId("296").publication).toEqual({ name: "Buletinul Oficial", part: null, number: "140", date: { year: 1972, month: 12, day: 1 } });
  });

  it("takes a code's date from its enacting law when the heading has none", () => {
    const original = acts.find((a) => a.sourceIdentifier === "41627")!;
    expect(original.actDate).toEqual({ year: 2003, month: 1, day: 24 });
    expect(original.actYear).toBe(2003);
  });

  it("labels the 'cu modificări până în august 2001' record as consolidated", () => {
    const c = acts.find((a) => a.sourceIdentifier === "31995")!;
    expect(c.versionKind).toBe("CONSOLIDATED");
    const blocking = validateAct(c, { now }).filter((i) => i.requiresReview).map((i) => i.ruleCode);
    expect(blocking).not.toContain("META_PUBLICATION_UNPARSED");
  });

  it("does not apply article-numbering rules to court decisions", () => {
    const decizie = acts.find((a) => a.sourceIdentifier === "199481")!;
    expect(decizie.actType).toBe("DECIZIE");
    expect(validateAct(decizie, { now }).map((i) => i.ruleCode)).not.toContain("STRUCTURE_FIRST_ARTICLE");
  });

  it("does not misread a parenthesised law reference as the heading", () => {
    const original = acts.find((a) => a.sourceIdentifier === "41627")!;
    // "CODUL MUNCII din 2003 (LEGE nr. 53 din 24 ianuarie 2003)"
    expect(original.headingType).toBeNull();
    expect(original.actNumber).toBeNull();
  });
});

describe("Search number=53 year=2003, page 2", () => {
  it("parses a page containing a 1.29 M character annex", () => {
    const { records, failures } = load("search_number53_year2003_p2.xml");
    expect(failures).toEqual([]);
    const annex = records.map(normalizeRecord).find((a) => a.actType === "ANEXA")!;
    expect(annex.originalContent.length).toBeGreaterThan(1_000_000);
  });
});

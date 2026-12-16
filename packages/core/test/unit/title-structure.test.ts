import { describe, expect, it } from "vitest";
import { parseSearchResponse } from "../../src/providers/just-ro/soap-parser.js";
import { parseParagraphs, parseStructure } from "../../src/text/structure.js";
import { parsePublicationReference, parseTitle } from "../../src/text/title.js";
import { realSearchFixture } from "../helpers.js";

const [decret, ordin, hotarare] = parseSearchResponse(realSearchFixture()).records;

describe("parseTitle on real titles", () => {
  it("splits heading, authority and publication", () => {
    const t = parseTitle(decret!.rawTitle);
    expect(t.title).toBe("DECRET nr. 190 din 1 februarie 2018 pentru numirea unui procuror");
    expect(t.headingType).toBe("DECRET");
    expect(t.number).toBe("190");
    expect(t.actDate).toEqual({ year: 2018, month: 2, day: 1 });
    // Cedilla ş from the source becomes comma-below ș.
    expect(t.issuingAuthority).toBe("Președintele României");
    expect(t.publication).toEqual({ name: "Monitorul Oficial", part: null, number: "104", date: { year: 2018, month: 2, day: 2 } });
  });

  it("handles multi-word headings and authorities", () => {
    const t = parseTitle(ordin!.rawTitle);
    expect(t.issuingAuthority).toBe("Agenția Națională de Cadastru și Publicitate Imobiliară");
    expect(t.publication?.number).toBe("235");
    const h = parseTitle(hotarare!.rawTitle);
    expect(h.headingType).toBe("HOTĂRÂRE");
    expect(h.actDate).toEqual({ year: 2018, month: 4, day: 4 });
  });
});

describe("parseTitle on formats not present in the fixture", () => {
  it("normalizes thousands separators in act numbers", () => {
    expect(parseTitle("HOTĂRÂRE nr. 1.288 din 4 decembrie 2012 privind ceva").number).toBe("1288");
  });

  it("returns nulls rather than guessing when the heading has no number or date", () => {
    const t = parseTitle("CODUL CIVIL (republicat)");
    expect(t).toMatchObject({ title: "CODUL CIVIL (republicat)", number: null, actDate: null, publication: null });
  });

  it("parses publication references with Partea I", () => {
    expect(parsePublicationReference("Monitorul Oficial al României, Partea I, nr. 345 din 18 mai 2011")).toEqual({
      name: "Monitorul Oficial",
      part: "I",
      number: "345",
      date: { year: 2011, month: 5, day: 18 },
    });
  });

  it("rejects an impossible publication date", () => {
    expect(parsePublicationReference("Monitorul Oficial nr. 1 din 31 aprilie 2011")).toBeNull();
  });
});

describe("parseStructure on real texts", () => {
  it("recognises ARTICOL UNIC", () => {
    const s = parseStructure(decret!.rawText);
    expect(s.articles.map((a) => a.key)).toEqual(["UNIC"]);
    expect(s.articles[0]!.content).toMatch(/^Domnul Borteș Mihai se numește/);
    expect(s.blocks[0]!.kind).toBe("preamble");
  });

  it("splits numbered articles and paragraphs", () => {
    const s = parseStructure(ordin!.rawText);
    expect(s.articles.map((a) => a.key)).toEqual(["1", "2", "3"]);
    const art2 = s.articles[1]!;
    expect(art2.paragraphs.map((p) => p.label)).toEqual(["(1)", "(2)", "(3)"]);
    expect(art2.paragraphs[1]!.text).toBe("Vechile evidențe se păstrează în arhiva biroului teritorial și pot fi consultate pentru istoric.");
    // The article heading is not part of the content.
    expect(art2.content.startsWith("(1)")).toBe(true);
  });

  it("does not attribute annex blocks to the last article", () => {
    const s = parseStructure(hotarare!.rawText);
    expect(s.articles.map((a) => a.key)).toEqual(["1", "2"]);
    expect(s.articles[1]!.content).not.toContain("DATELE DE IDENTIFICARE");
    expect(s.blocks.at(-1)!.kind).toBe("annex");
  });

  it("does not treat in-sentence references as paragraph markers", () => {
    const s = parseStructure(decret!.rawText);
    // The preamble contains "art. 100 alin. (1)" which must not create paragraphs.
    expect(s.articles[0]!.paragraphs).toEqual([]);
  });
});

describe("parseStructure on synthetic layouts", () => {
  it("handles superscript article numbers and division headings", () => {
    const text = [
      "Preambul de test",
      "CAPITOLUL I Dispoziții generale",
      "Articolul 1   Text unu.",
      "Articolul 1^1   Text unu indice unu.",
      "Art. 2   Text doi.",
    ].join("\n + \n");
    const s = parseStructure(text);
    expect(s.articles.map((a) => a.key)).toEqual(["1", "1^1", "2"]);
    expect(s.blocks.map((b) => b.kind)).toEqual(["preamble", "division", "article", "article", "article"]);
  });

  it("flags paragraph numbering that skips", () => {
    expect(parseParagraphs("(1)   unu.   (3)   trei.")).toEqual({ paragraphs: [], irregular: true });
  });

  it("accepts inserted paragraphs like (2^1)", () => {
    const r = parseParagraphs("(1)   unu.   (2)   doi.   (2^1)   doi indice unu.   (3)   trei.");
    expect(r.irregular).toBe(false);
    expect(r.paragraphs.map((p) => p.label)).toEqual(["(1)", "(2)", "(2^1)", "(3)"]);
  });
});

describe("annexes placed between articles", () => {
  it("resumes article parsing when numbering continues after an annex", () => {
    const text = [
      "Articolul 1 Unu.",
      "Articolul 2 Doi.",
      "Anexa nr. 1 la titlul I Lista de test",
      "Articolul 1 Articol propriu al anexei.",
      "Articolul 3 Trei.",
    ].join("\n + \n");
    const s = parseStructure(text);
    expect(s.articles.map((a) => a.key)).toEqual(["1", "2", "3"]);
    expect(s.blocks.map((b) => b.kind)).toEqual(["article", "article", "annex", "annex", "article"]);
  });
});

describe("amending acts quoting articles of other acts", () => {
  it("keeps a quoted arabic article inside the roman article that inserts it", () => {
    const text = [
      "Articolul I  Legea nr. 183/2026 se modifică după cum urmează:",
      "1. După articolul 28 se introduce un nou articol, articolul 29, cu următorul cuprins:",
      "Articolul 29  (1) Text nou.  (1^1) Alt text.",
      "Articolul II  Prezenta ordonanță intră în vigoare la data publicării.",
    ].join("\n+\n");
    const s = parseStructure(text);
    expect(s.articles.map((a) => a.key)).toEqual(["I", "II"]);
    expect(s.articles[0]!.content).toContain("Articolul 29 (1) Text nou.");
    expect(s.blocks.filter((b) => b.kind === "article").map((b) => b.articleKey)).toEqual(["I", "I", "II"]);
  });

  it("keeps quoted articles inside an 'Articol unic'", () => {
    const text = ["Articol unic  Se aprobă Ordonanța cu următoarea modificare:", "Art. 5  Text nou."].join("\n+\n");
    const s = parseStructure(text);
    expect(s.articles.map((a) => a.key)).toEqual(["UNIC"]);
    expect(s.articles[0]!.content).toContain("Art. 5 Text nou.");
  });

  it("still splits ordinary arabic-numbered acts", () => {
    const s = parseStructure(["Articolul 1  Unu.", "Articolul 2  Doi."].join("\n+\n"));
    expect(s.articles.map((a) => a.key)).toEqual(["1", "2"]);
  });
});

describe("annexes with their own article numbering", () => {
  it("keeps every article of a protocol annexed to the act inside the annex", () => {
    // SYNTHETIC, modelled on ORDIN nr. 1.069/2016: 5 articles, then a protocol
    // in annex 3 numbered 1-12.
    const own = [1, 2, 3, 4, 5].map((n) => `Articolul ${n}  Text ${n}.`);
    const protocol = Array.from({ length: 12 }, (_, i) => `Articolul ${i + 1}  Protocol ${i + 1}.`);
    const s = parseStructure([...own, "Anexa nr. 3  PROTOCOL", ...protocol, "Anexa nr. 1 la protocol  Date"].join("\n+\n"));
    expect(s.articles.map((a) => a.key)).toEqual(["1", "2", "3", "4", "5"]);
    expect(s.blocks.filter((b) => b.kind === "annex")).toHaveLength(14);
  });
});

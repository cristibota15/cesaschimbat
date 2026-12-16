import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { containsProvision, displayText, extractProvision, findAmendmentSections, parseProvision, provisionLabel } from "../../src/amendments/instructions.js";
import { findMentions } from "../../src/watch/classify.js";

const fixture = JSON.parse(readFileSync(resolve(__dirname, "../fixtures/just-ro/2026-12-15/amending-excerpts.json"), "utf8")) as {
  acts: Record<string, { text: string }>;
  codulFiscal2015: { articles: Record<string, string> };
};
const codulFiscal = (h: string) => findMentions(h)[0]?.spec.key === "codul-fiscal";
const sections = (slug: string) => findAmendmentSections(fixture.acts[slug]!.text, codulFiscal);

describe("findAmendmentSections on real amending acts", () => {
  it("OUG 52/2026: one section on Codul fiscal with 13 numbered points", () => {
    const [s, ...rest] = sections("oug-52-2026");
    expect(rest).toHaveLength(0);
    expect(s!.heading).toBe("Articolul I");
    expect(s!.instructions.map((i) => i.point)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13"]);
    expect(s!.instructions.map((i) => `${i.op} ${provisionLabel(i.target)}`).slice(0, 3)).toEqual(["MODIFY art. 331 alin. (6)", "INSERT art. 456 alin. (1^1)", "INSERT art. 456 alin. (3^1)"]);
    const first = s!.instructions[0]!;
    expect(first.instruction).toBe("La articolul 331, alineatul (6) se modifică și va avea următorul cuprins:");
    expect(first.newText).toBe("(6) Prevederile alin. (2) lit. c)-f) și i)-l) se aplică până la data de 31 decembrie 2030 inclusiv.");
  });

  it("Legea 213/2026: one instruction inside one sentence, the act cited in the middle", () => {
    const [s] = sections("legea-213-2026");
    expect(s!.instructions).toHaveLength(1);
    const i = s!.instructions[0]!;
    expect(i.point).toBeNull();
    expect(provisionLabel(i.target)).toBe("art. 8 alin. (5) lit. a)");
    expect(i.newText).toMatch(/^a\) persoana este autorizată/u);
    // The text stops before the next article of the amending act.
    expect(i.newText).not.toMatch(/Articolul II|Prevederile art\. I se aplică/u);
  });

  it("Legea 204/2026: skips the approval of an ordinance, reads a section on one article with an unnumbered change", () => {
    const all = sections("legea-204-2026");
    expect(all.map((s) => s.heading)).toEqual(["Articolul II"]);
    const i = all[0]!.instructions[0]!;
    expect(i.op).toBe("INSERT");
    expect(provisionLabel(i.target)).toBe("art. 342 alin. (1^10), (1^11)");
    expect(i.newText).not.toMatch(/PREȘEDINTELE|Această lege a fost adoptată/u);
  });

  it("OUG 38/2026 art. XI and OG 4/2022: superscript paragraphs and plural new letters", () => {
    expect(provisionLabel(sections("oug-38-2026")[0]!.instructions[0]!.target)).toBe("art. 435 alin. (3^15)");
    const og4 = sections("og-4-2022")[0]!.instructions;
    expect(og4.map((i) => i.point)).toEqual(["1", "2", "3", "4"]);
    expect(provisionLabel(og4[2]!.target)).toBe("art. 294 alin. (1) lit. l^1), l^2)");
  });

  it("ignores sections that amend other acts", () => {
    expect(findAmendmentSections(fixture.acts["oug-52-2026"]!.text, (h) => findMentions(h)[0]?.spec.key === "codul-de-procedura-fiscala")).toEqual([]);
  });
});

describe("parseProvision", () => {
  it("reads lists and ranges", () => {
    expect(parseProvision("La articolul 43, alineatele (2)-(5)").paragraphs).toEqual(["2", "3", "4", "5"]);
    expect(parseProvision("La articolul 345, alineatele (4) și (5)").paragraphs).toEqual(["4", "5"]);
    expect(parseProvision("La articolul 1, punctul 19").points).toEqual(["19"]);
    expect(parseProvision("La articolul 9 alineatul (2), partea introductivă").intro).toBe(true);
  });
});

describe("extractProvision on the stored 2015 Codul fiscal", () => {
  const art = fixture.codulFiscal2015.articles;

  it("finds a paragraph, skipping references such as “alin. (2)”", () => {
    const p6 = extractProvision(art["331"]!, parseProvision("La articolul 331, alineatul (6)"));
    expect(p6).toMatch(/^\(6\) Prevederile alin\. \(2\) lit\. c\)/u);
    expect(p6).toMatch(/31 decembrie 2018 inclusiv\.$/u);
  });

  it("finds a letter inside a paragraph of an article stored without paragraph structure", () => {
    const a = extractProvision(art["8"]!, parseProvision("La articolul 8 alineatul (5), litera a)"));
    expect(a).toMatch(/^a\) persoana este autorizată/u);
    expect(a).not.toMatch(/\sb\)\s/u);
  });

  it("returns null for a provision that is not there", () => {
    expect(extractProvision(art["331"]!, parseProvision("La articolul 331, alineatul (60)"))).toBeNull();
  });

  it("reads a paragraph out of an earlier amendment that rewrote the whole article", () => {
    const article = "Articolul 166 Reguli speciale (1) Primul alineat. ... (2) Al doilea alineat, conform alin. (1) . ... (3) Al treilea.";
    const target = parseProvision("La articolul 166, alineatul (2)");
    expect(extractProvision(article, target, parseProvision("Articolul 166"))).toBe("(2) Al doilea alineat, conform alin. (1) . ...");
    expect(containsProvision(parseProvision("articolul 166"), target)).toBe(true);
    expect(containsProvision(parseProvision("La articolul 166, alineatul (3)"), target)).toBe(false);
  });
});

describe("displayText", () => {
  it("turns the source's “...” separators into line breaks", () => {
    expect(displayText("a) unu; ... b) doi; ...")).toBe("a) unu;\nb) doi;");
  });
});

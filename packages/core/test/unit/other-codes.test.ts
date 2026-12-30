import { describe, expect, it } from "vitest";
import { parseConsolidatedPage } from "../../src/consolidated/page.js";
import { consolidatedArticles } from "../../src/consolidated/provisions.js";
import { missingNumbers } from "../../src/consolidated/sync.js";
import { findMentions } from "../../src/watch/classify.js";
import { isWatchedRecord, watchedAct } from "../../src/watch/scope.js";

const keys = (t: string) => findMentions(t).map((m) => m.spec.key);

describe("the other codes", () => {
  it("finds each code by name and by number", () => {
    expect(keys("pentru modificarea Legii nr. 286/2009 privind Codul penal")).toEqual(["codul-penal", "codul-penal"]);
    expect(keys("completarea Codului de procedură penală")).toEqual(["codul-de-procedura-penala"]);
    expect(keys("Codul de procedură civilă și Codul civil")).toEqual(["codul-de-procedura-civila", "codul-civil"]);
    expect(keys("Legea nr. 53/2003 – Codul muncii")).toEqual(["codul-muncii", "codul-muncii"]);
    expect(keys("Ordonanța de urgență a Guvernului nr. 57/2019 privind Codul administrativ")).toEqual(["codul-administrativ", "codul-administrativ"]);
  });
  it("leaves older codes and longer numbers alone", () => {
    expect(keys("Codul penal din 1969")).toEqual([]);
    expect(keys("Codul civil din 1864")).toEqual([]);
    expect(keys("Legea nr. 1286/2009")).toEqual([]);
    expect(keys("Codul de procedură fiscală")).toEqual(["codul-de-procedura-fiscala"]);
  });
  it("recognises the text record, not a namesake", () => {
    const rec = (title: string, actYear: number) => ({ actType: "COD" as const, actNumber: null, actYear, title });
    expect(isWatchedRecord(watchedAct("codul-muncii")!, rec("CODUL MUNCII din 24 ianuarie 2003 (*republicat*) ( Legea nr. 53/2003 )", 2003))).toBe(true);
    expect(isWatchedRecord(watchedAct("codul-muncii")!, rec("CODUL MUNCII din 23 noiembrie 1972", 1972))).toBe(false);
    expect(isWatchedRecord(watchedAct("codul-civil")!, rec("CODUL CIVIL din 17 iulie 2009 (*republicat*)", 2009))).toBe(true);
    expect(isWatchedRecord(watchedAct("codul-penal")!, rec("CODUL DE PROCEDURĂ PENALĂ din 1 iulie 2010", 2010))).toBe(false);
  });
  it("reads articles inside a division it does not know, and numbers with a dot", () => {
    const art = (n: string) => `<span class="S_ART"><span class="S_ART_TTL">Articolul ${n}</span><span class="S_ART_BDY">Text ${n}</span></span>`;
    const html = `<input id="id_act" value="9"/><div id="div_Formaconsolidata"><span class="S_DEN">CODUL CIVIL</span><span class="S_CRT"><span class="S_CRT_TTL">Cartea V</span><span class="S_CRT_BDY"><span class="S_PRG"><span class="S_PRG_TTL">§1.</span><span class="S_PRG_DEN">Dispoziții</span><span class="S_PRG_BDY">${art("1.381")}${art("1 382")}</span></span></span></span></div>`;
    const a = consolidatedArticles(parseConsolidatedPage(html));
    expect(a.map((x) => x.key)).toEqual(["1381", "1382"]);
    expect(a[0]!.divisions.join(" / ")).toContain("§1.");
  });
  it("names the articles a misread page lost", () => {
    expect(missingNumbers(["1", "2", "5", "5^1", "7"])).toBe("3-4, 6 (highest 7)");
  });
  it("finds articles whatever unit groups them", () => {
    const art = (n: number) => `<span class="S_ART"><span class="S_ART_TTL">Articolul ${n}</span><span class="S_ART_BDY">Text ${n}</span></span>`;
    const box = (c: string, label: string, body: string) => `<span class="S_${c}"><span class="S_${c}_TTL">${label}</span><span class="S_${c}_BDY">${body}</span></span>`;
    const inner = [
      art(1),
      box("PCT", "1.", art(2) + art(3)), // marked as a point
      `<span class="S_PAR">Subtitlu <span><span>${art(4)}</span></span></span>`, // inside a paragraph
      `<span class="S_BLC"><span class="S_BLC_BDY">${art(5)}</span></span>`,
      `<span class="S_SSEC"><span class="S_SSEC_TTL">§2.</span>${art(6)}</span>`, // no body element
      box("SSEC", "§3.", art(7)) ,
      art(8),
    ].join("");
    const html = `<input id="id_act" value="9"/><div id="div_Formaconsolidata"><span class="S_DEN">CODUL CIVIL</span>${box("SEC", "Secțiunea 1", inner)}</div>`;
    const a = consolidatedArticles(parseConsolidatedPage(html));
    expect(a.map((x) => x.key)).toEqual(["1", "2", "3", "4", "5", "6", "7", "8"]);
    expect(a[1]!.divisions).toEqual(["Secțiunea 1", "1."]);
    expect(a[7]!.divisions).toEqual(["Secțiunea 1"]);
  });
});

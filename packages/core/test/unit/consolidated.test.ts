import { describe, expect, it } from "vitest";
import {
  ConsolidatedPageError,
  consolidatedArticles,
  findProvision,
  keyedUnitTree,
  latestChanges,
  parseChangeNote,
  parseConsolidatedPage,
  parseNoteDetails,
  unitText,
} from "../../src/index.js";
import { ART_331_NOW, LEGEA_296, note, OLD_NOTE, OUG_52, page, unit } from "../consolidated-pages.js";

describe("parseConsolidatedPage", () => {
  it("reads the header, the history and the unit tree", () => {
    const p = parseConsolidatedPage(page(ART_331_NOW));
    expect(p.documentId).toBe("316786");
    expect(p.title).toBe("CODUL FISCAL din 8 septembrie 2015");
    expect(p.subtitle).toBe("(Legea nr. 227/2015)");
    expect(p.publication).toBe("MONITORUL OFICIAL nr. 688 din 10 septembrie 2015");
    expect(p.asOf).toEqual({ year: 2026, month: 12, day: 11 });
    expect(p.history).toEqual([
      { documentId: null, date: { year: 2026, month: 12, day: 11 } },
      { documentId: "315385", date: { year: 2026, month: 10, day: 25 } },
    ]);
    const art = p.units[0]!.children[0]!.children[0]!;
    expect(art.kind).toBe("ART");
    expect(art.children.map((c) => `${c.kind}${c.label}`)).toEqual(["PAR", "ALN(1)", "ALN(2)", "ALN(6)"]);
    expect(art.children[3]!.notes).toHaveLength(1);
    // The note is not part of the text.
    expect(art.children[3]!.text).toBe("Prevederile alin. (2) se aplică până la data de 31 decembrie 2030 inclusiv.");
  });

  it("refuses a page without a consolidated form", () => {
    expect(() => parseConsolidatedPage("<html><body><p>Eroare</p></body></html>")).toThrow(ConsolidatedPageError);
  });

  it("nests letters an older page left next to their alineat", () => {
    // Consolidations before 2023 close the alineat before its letters.
    const loose = unit(
      "ART",
      "Articolul 154",
      unit("ALN", "(1)", "Sunt exceptate:") + unit("LIT", "a)", "copiii;") + unit("LIT", "m)", "persoanele care execută o pedeapsă;") + unit("ALN", "(2)", "Altele."),
    );
    const [article] = consolidatedArticles(parseConsolidatedPage(page(loose)));
    expect(article!.unit.children.map((c) => `${c.kind}${c.label}`)).toEqual(["ALN(1)", "ALN(2)"]);
    expect(findProvision(article!, "(1)|m)")?.text).toBe("persoanele care execută o pedeapsă;");
  });
});

describe("change notes", () => {
  it("reads the date and the amending act", () => {
    const n = parseChangeNote(`(${OUG_52})`);
    expect(n?.date).toEqual({ year: 2026, month: 12, day: 11 });
    const d = parseNoteDetails(n!.text);
    expect(d.op).toBe("MODIFIED");
    expect(d.byAct).toEqual({
      heading: "ORDONANȚA DE URGENȚĂ nr. 52 din 11 decembrie 2026",
      actType: "ORDONANTA_URGENTA",
      number: "52",
      date: { year: 2026, month: 12, day: 11 },
    });
    expect(d.publication).toEqual({ number: "1019", date: { year: 2026, month: 12, day: 11 } });
  });

  it("knows insertions, repeals and the articled act names", () => {
    expect(parseNoteDetails(LEGEA_296).op).toBe("INSERTED");
    expect(parseNoteDetails(LEGEA_296).byAct?.actType).toBe("LEGE");
    expect(parseNoteDetails("Litera c) a fost abrogată de Articolul I din HOTĂRÂREA nr. 1 din 6 ianuarie 2016").op).toBe("REPEALED");
    expect(parseNoteDetails("Litera c) a fost abrogată de Articolul I din HOTĂRÂREA nr. 1 din 6 ianuarie 2016").byAct?.actType).toBe("HOTARARE_GUVERN");
  });

  it("is not a note without the (la DD-MM-YYYY, …) form", () => {
    expect(parseChangeNote("(1) Furnizorii aplică taxarea inversă.")).toBeNull();
  });
});

describe("provisions", () => {
  const [article] = consolidatedArticles(parseConsolidatedPage(page(ART_331_NOW)));

  it("lists articles with their heading and divisions", () => {
    expect(article!.key).toBe("331");
    expect(article!.title).toBe("Măsuri de simplificare");
    expect(article!.divisions).toEqual(["Titlul VII Taxa pe valoarea adăugată", "Capitolul XIV Dispoziții comune"]);
  });

  it("gives every provision a stable key and a citation label", () => {
    const changes = latestChanges(article!);
    expect(changes.map((c) => [c.provisionKey, c.label, c.details.op])).toEqual([
      ["(2)|l)", "art. 331 alin. (2) lit. l)", "INSERTED"],
      ["(6)", "art. 331 alin. (6)", "MODIFIED"],
    ]);
    expect(changes[1]!.newText).toBe("(6) Prevederile alin. (2) se aplică până la data de 31 decembrie 2030 inclusiv.");
  });

  it("leaves out a change covered by a later change of the enclosing provision", () => {
    const art = unit("ART", "Articolul 331", unit("ALN", "(2)", "Se aplică:" + unit("LIT", "a)", "deșeuri;" + note(OLD_NOTE.replace("Alineatul (2)", "Litera a)"))) + note(OUG_52)));
    const [a] = consolidatedArticles(parseConsolidatedPage(page(art)));
    expect(latestChanges(a!).map((c) => c.provisionKey)).toEqual(["(2)"]);
  });

  it("numbers repeated labels and unlabelled units", () => {
    const art = unit("ART", "Articolul 7", unit("PCT", "1.", "activitate dependentă:" + unit("LIT", "a)", "unu") + unit("LIT", "a)", "doi")) + `<span class="S_PAR">Text liber.</span>`);
    const [a] = consolidatedArticles(parseConsolidatedPage(page(art)));
    expect(keyedUnitTree(a!).children.map((c) => c.key)).toEqual(["1.", "par#1"]);
    expect(keyedUnitTree(a!).children[0]!.children.map((c) => c.key)).toEqual(["1.|a)", "1.|a)#2"]);
  });

  it("renders a provision with its sub-units one per line", () => {
    expect(unitText(findProvision(article!, "(2)")!)).toBe("(2) Se aplică pentru:\na) livrarea de deșeuri;\nl) livrarea de energie;");
  });

  it("numbers a second article with the same number", () => {
    const twice = unit("ART", "Articolul 1", "Unu.") + unit("ART", "Articolul 1", "Doi.");
    expect(consolidatedArticles(parseConsolidatedPage(page(twice))).map((a) => a.key)).toEqual(["1", "1#2"]);
  });

  it("reads the norms' points, numbered again in every title, as units of their own", () => {
    // HG 1/2016: no articles; "1." with an empty body, then its alineats as siblings.
    const title = (roman: string, name: string, body: string) => unit("TTL", `Titlul ${roman}`, body, name);
    const norms =
      title(
        "I",
        "Dispoziții generale",
        unit(
          "SEC",
          "Secţiunea 1",
          unit("PCT", "1.", "") +
            unit("ALN", "(1)", "În aplicarea prevederilor art. 7 pct. 3 din Legea nr. 227/2015 privind Codul fiscal, se are în vedere raportul juridic.") +
            unit("ALN", "(2)", "Criteriile sunt:") +
            unit("LIT", "a)", "libertatea;") +
            unit("PCT", "2.", "Persoane afiliate."),
          "Activitatea independentă",
        ) + unit("ANX", "Anexa nr. 1", "Formular.", "Model"),
      ) + title("VII", "Taxa pe valoarea adăugată", unit("PCT", "1.", "Norme TVA." + note(OUG_52)) + unit("ANX", "Anexa nr. 1", "Alt formular.", "Model TVA"));
    const articles = consolidatedArticles(parseConsolidatedPage(page(norms)));
    expect(articles.map((a) => [a.key, a.kind, a.label])).toEqual([
      ["titlul-i-pct-1", "POINT", "Punctul 1"],
      ["titlul-i-pct-2", "POINT", "Punctul 2"],
      ["anexa-1", "ANNEX", "Anexa nr. 1"],
      ["titlul-vii-pct-1", "POINT", "Punctul 1"],
      ["titlul-vii-anexa-1", "ANNEX", "Anexa nr. 1"],
    ]);
    const [first] = articles;
    expect(first!.title).toBe("Aplicarea art. 7 pct. 3 din Codul fiscal");
    expect(first!.divisions).toEqual(["Titlul I Dispoziții generale", "Secțiunea 1 Activitatea independentă"]);
    // Its alineats, and the letter left next to (2), are its own.
    expect(keyedUnitTree(first!).children.map((c) => c.key)).toEqual(["(1)", "(2)"]);
    expect(findProvision(first!, "(2)|a)")?.text).toBe("libertatea;");
    // Cited as the norms are: title and point.
    expect(latestChanges(articles[3]!).map((c) => c.label)).toEqual(["Titlul VII pct. 1"]);
  });

  it("gives a note that follows a unit to that unit, when the note names it", () => {
    // Norms, Titlul V pct. 9: the note on alineat (4) comes after it, inside the point.
    const repeal =
      "la 25-05-2018, Alineatul (4) din Punctul 9. , Sectiunea 1 , Capitolul III , Titlul V a fost abrogat de Punctul 64, Litera D, ARTICOL UNIC din HOTĂRÂREA nr. 354 din 16 mai 2018, publicată în MONITORUL OFICIAL nr. 442 din 25 mai 2018";
    const point = unit("TTL", "Titlul V", unit("PCT", "9.", "(1) Text." + unit("ALN", "(4)", "Abrogat.") + note(repeal) + unit("ALN", "(5)", "Altul.")), "Contribuții");
    const [a] = consolidatedArticles(parseConsolidatedPage(page(point)));
    expect(latestChanges(a!).map((c) => [c.label, c.details.op, c.newText])).toEqual([["Titlul V pct. 9 alin. (4)", "REPEALED", "(4) Abrogat."]]);
  });

  it("keeps a following note on the parent when it names another unit", () => {
    const other = OUG_52.replace("Alineatul (6)", "Alineatul (2)");
    const art = unit("ART", "Articolul 331", unit("ALN", "(1)", "Unu.") + note(other));
    const [a] = consolidatedArticles(parseConsolidatedPage(page(art)));
    expect(latestChanges(a!).map((c) => c.provisionKey)).toEqual([""]);
  });
});

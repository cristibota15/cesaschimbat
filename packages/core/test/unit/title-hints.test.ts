import { describe, expect, it } from "vitest";
import { parseActReferences, titleRelationshipHints } from "../../src/relations/title-hints.js";

// Titles as stored from legislatie.just.ro (dev database, 2026-12-06).
const hint = (title: string, self?: Parameters<typeof titleRelationshipHints>[1]) =>
  titleRelationshipHints(title, self).map((h) => [h.kind, h.target.actType, h.target.number, h.target.year, h.confidence]);

describe("parseActReferences", () => {
  it("reads the usual forms", () => {
    const refs = parseActReferences(
      "Legea nr. 53/2003, Legii nr. 1.072/2009, Ordonanței de urgență a Guvernului nr. 14/2002, Ordonanța Guvernului nr. 15/1996, Hotărîrii Guvernului României nr. 382 din 31 mai 1991, Decretului nr. 31/1990",
    );
    expect(refs.map((r) => [r.actType, r.number, r.year])).toEqual([
      ["LEGE", "53", 2003],
      ["LEGE", "1072", 2009],
      ["ORDONANTA_URGENTA", "14", 2002],
      ["ORDONANTA", "15", 1996],
      ["HOTARARE_GUVERN", "382", 1991],
      ["DECRET", "31", 1990],
    ]);
  });

  it("ignores references without a year and article numbers", () => {
    expect(parseActReferences("DECRET nr. 718 din 7 septembrie 2015 pentru promulgarea Legii privind Codul fiscal")).toEqual([]);
    expect(parseActReferences("art. 155 alin. (1) din Codul penal")).toEqual([]);
  });
});

describe("titleRelationshipHints", () => {
  it("amendments", () => {
    expect(hint("LEGE nr. 12 din 20 ianuarie 2015 pentru modificarea și completarea Legii nr. 53/2003 - Codul muncii")).toEqual([["AMENDS", "LEGE", "53", 2003, 0.9]]);
    expect(hint("LEGE nr. 22 din 2 martie 2010 pentru completarea Legii nr. 571/2003 privind Codul fiscal")).toEqual([["AMENDS", "LEGE", "571", 2003, 0.9]]);
    expect(hint("HOTĂRÎREA nr. 31 din 25 ianuarie 1992 privind modificarea unor prevederi ale Hotărîrii Guvernului României nr. 382 din 31 mai 1991 privind garantarea")).toEqual([
      ["AMENDS", "HOTARARE_GUVERN", "382", 1991, 0.9],
    ]);
  });

  it("verbs inside a quoted title are not the act's own: a promulgation decree only references", () => {
    expect(
      hint(
        "DECRET nr. 350 din 21 mai 2001 pentru promulgarea Legii privind aprobarea Ordonanței de urgență a Guvernului nr. 82/1999 pentru modificarea alin. 3 al art. 4 din Ordonanța Guvernului nr. 15/1996 privind întărirea disciplinei",
        { actType: "DECRET", actNumber: "350", actYear: 2001 },
      ),
    ).toEqual([
      ["REFERENCES", "ORDONANTA_URGENTA", "82", 1999, 0.6],
      ["REFERENCES", "ORDONANTA", "15", 1996, 0.6],
    ]);
  });

  it("a later verb that belongs to a named act's title is ignored", () => {
    expect(hint("LEGE nr. 1 din 2 martie 2020 privind aprobarea Ordonanței de urgență a Guvernului nr. 5/2020 pentru modificarea Legii nr. 53/2003")).toEqual([
      ["APPROVES", "ORDONANTA_URGENTA", "5", 2020, 0.9],
      ["REFERENCES", "LEGE", "53", 2003, 0.6],
    ]);
  });

  it("court decisions only reference the acts they discuss", () => {
    expect(
      hint(
        "DECIZIA nr. 247 din 25 aprilie 2017 referitoare la excepția de neconstituționalitate a dispozițiilor art. 5 alin. (2) din Legea nr. 71/2011 pentru punerea în aplicare a Legii nr. 287/2009 privind Codul civil",
        { actType: "DECIZIE_CCR", actNumber: "247", actYear: 2017 },
      ),
    ).toEqual([
      ["REFERENCES", "LEGE", "71", 2011, 0.6],
      ["REFERENCES", "LEGE", "287", 2009, 0.6],
    ]);
  });

  it("approval, implementation and corrections", () => {
    expect(hint("LEGE nr. 350 din 6 iunie 2002 privind aprobarea Ordonanței de urgență a Guvernului nr. 14/2002 pentru ratificarea Memorandumului")).toEqual([
      ["APPROVES", "ORDONANTA_URGENTA", "14", 2002, 0.9],
    ]);
    expect(hint("NORME METODOLOGICE din 6 ianuarie 2016 de aplicare a Legii nr. 227/2015 privind Codul fiscal")).toEqual([["IMPLEMENTS", "LEGE", "227", 2015, 0.8]]);
    expect(hint("RECTIFICARE nr. 287 din 17 iulie 2009 referitoare la Legea nr. 287/2009 privind Codul civil", { actType: "RECTIFICARE", actNumber: "287", actYear: 2009 })).toEqual([
      ["CORRECTS", "LEGE", "287", 2009, 0.9],
    ]);
  });

  it("decisions that mention laws get plain references", () => {
    expect(
      hint("DECIZIE nr. 350 din 10 decembrie 2002 referitoare la excepția de neconstituționalitate a dispozițiilor art. 74 și 95 din Legea nr. 188/1999 privind Statutul funcționarilor publici"),
    ).toEqual([["REFERENCES", "LEGE", "188", 1999, 0.6]]);
  });

  it("an act does not point at itself, and titles without numbered references give nothing", () => {
    expect(hint("CODUL MUNCII din 24 ianuarie 2003 (*republicat*) ( Legea nr. 53/2003 )", { actType: "LEGE", actNumber: "53", actYear: 2003 })).toEqual([]);
    expect(hint("LEGE nr. 227 din 8 septembrie 2015 privind Codul fiscal")).toEqual([]);
  });
});

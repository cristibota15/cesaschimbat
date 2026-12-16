import { describe, expect, it } from "vitest";
import { codeNameMatches, parseTextReference } from "../../src/text/text-reference.js";

// Header-only records as stored (normalized) for the dev database, 2026-12-15.
const JOINT_ORDER_966 =
  'ORDIN nr. 966 din 30 iulie 2026 pentru modificarea Ordinului viceprim-ministrului, ministrul dezvoltării regionale și administrației publice, al ministrului finanțelor publice și al ministrului afacerilor interne nr. 1.069/1.578/114/2016 pentru aplicarea pct. 101 din titlul IX "Impozite și taxe locale" din Normele metodologice de aplicare a Legii nr. 227/2015 privind Codul fiscal , aprobate prin Hotărârea Guvernului nr. 1/2016 EMITENT MINISTERUL DEZVOLTĂRII, LUCRĂRILOR PUBLICE ȘI ADMINISTRAȚIEI Nr. 772 din 7 iulie 2026 MINISTERUL FINANȚELOR Nr. 966 din 30 iulie 2026 MINISTERUL AFACERILOR INTERNE Nr. 123 din 12 august 2026 Publicat în MONITORUL OFICIAL nr. 680 din 17 august 2026 ORDIN nr. 772 din 7 iulie 2026';
const LEGEA_227 =
  "LEGE nr. 227 din 8 septembrie 2015 privind Codul fiscal EMITENT PARLAMENTUL Publicat în MONITORUL OFICIAL nr. 688 din 10 septembrie 2015 COD FISCAL 08/09/2015";
const LEGEA_207 =
  "LEGE nr. 207 din 20 iulie 2015 privind Codul de procedură fiscală EMITENT PARLAMENTUL Publicat în MONITORUL OFICIAL nr. 547 din 23 iulie 2015 COD PR FISCALA 20/07/2015";
const LEGEA_53 =
  "LEGE nr. 53 din 24 ianuarie 2003 Codul muncii EMITENT PARLAMENTUL Republicat în MONITORUL OFICIAL nr. 345 din 18 mai 2011 CODUL MUNCII";

describe("parseTextReference", () => {
  it("reads the order that carries a joint order's text", () => {
    const ref = parseTextReference(JOINT_ORDER_966, { actType: "ORDIN", actNumber: "966", actDate: { year: 2026, month: 7, day: 30 } });
    expect(ref).toEqual({
      kind: "act",
      heading: "ORDIN nr. 772 din 7 iulie 2026",
      actType: "ORDIN",
      number: "772",
      date: { year: 2026, month: 7, day: 7 },
    });
  });

  it("ignores a pointer to the record itself", () => {
    expect(
      parseTextReference(JOINT_ORDER_966, { actType: "ORDIN", actNumber: "772", actDate: { year: 2026, month: 7, day: 7 } }),
    ).toBeNull();
  });

  it("reads code pointers, with and without a date", () => {
    expect(parseTextReference(LEGEA_227, { actType: "LEGE", actNumber: "227", actDate: { year: 2015, month: 9, day: 8 } })).toEqual({
      kind: "code",
      heading: "COD FISCAL 08/09/2015",
      words: ["fiscal"],
      date: { year: 2015, month: 9, day: 8 },
    });
    expect(parseTextReference(LEGEA_207, { actType: "LEGE", actNumber: "207", actDate: null })).toMatchObject({
      words: ["procedura", "fiscala"],
      date: { year: 2015, month: 7, day: 20 },
    });
    expect(parseTextReference(LEGEA_53, { actType: "LEGE", actNumber: "53", actDate: { year: 2003, month: 1, day: 24 } })).toMatchObject({
      heading: "CODUL MUNCII",
      date: { year: 2003, month: 1, day: 24 },
    });
  });

  it("returns null for text that does not end with a pointer", () => {
    const self = { actType: "HOTARARE_GUVERN" as const, actNumber: "31", actDate: null };
    expect(parseTextReference("HOTĂRÂRE nr. 31 din 1991 Publicat în MONITORUL OFICIAL nr. 9 din 18 ianuarie 1991 Act în curs de procesare.", self)).toBeNull();
    expect(parseTextReference("ORDIN nr. 5 fără Monitor ORDIN nr. 6 din 1 mai 2020", self)).toBeNull();
  });
});

describe("codeNameMatches", () => {
  it("matches abbreviated names against the code's type", () => {
    expect(codeNameMatches("CODUL DE PROCEDURĂ FISCALĂ", ["procedura", "fiscala"])).toBe(true);
    expect(codeNameMatches("CODUL FISCAL", ["procedura", "fiscala"])).toBe(false);
    expect(codeNameMatches("CODUL DE PROCEDURĂ CIVILĂ", ["procedura", "civila"])).toBe(true);
    expect(codeNameMatches("CODUL PENAL", ["procedura", "civila"])).toBe(false);
  });
});

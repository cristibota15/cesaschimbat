import type { ActType } from "@lege/db";
import { describe, expect, it } from "vitest";
import { classifyForWatch, findMentions } from "../../src/watch/classify.js";
import { readFixture } from "../helpers.js";

interface FixtureRecord {
  sourceIdentifier: string;
  actType: ActType;
  actNumber: string | null;
  actYear: number;
  title: string;
  expected: Record<string, string>;
}

const fixture = JSON.parse(readFixture("just-ro/2026-12-15/watch-titles.json")) as { records: FixtureRecord[] };

const kinds = (r: Parameters<typeof classifyForWatch>[0]) =>
  Object.fromEntries(classifyForWatch(r).filter((c) => c.foundIn === "title").map((c) => [c.watchKey, c.kind]));

describe("classifyForWatch on real titles (legislatie.just.ro, 2026-12-15, reviewed by hand)", () => {
  it.each(fixture.records.map((r) => [`${r.sourceIdentifier} ${r.title.slice(0, 70)}`, r] as const))("%s", (_name, r) => {
    expect(kinds({ actType: r.actType, actNumber: r.actNumber, actYear: r.actYear, title: r.title })).toEqual(r.expected);
  });
});

describe("classifyForWatch: title rules", () => {
  const act = (title: string, actType: ActType = "LEGE", actNumber: string | null = "1", actYear = 2026) => ({ actType, actNumber, actYear, title });

  it("keeps confidence below 1", () => {
    for (const r of fixture.records) {
      for (const c of classifyForWatch({ ...r, actNumber: r.actNumber })) expect(c.confidence).toBeLessThan(1);
    }
  });

  it("reads the norms' long name as the norms, not as the code it contains", () => {
    const spans = findMentions("din Normele metodologice de aplicare a Legii nr. 227/2015 privind Codul fiscal, aprobate prin Hotărârea Guvernului nr. 1/2016");
    expect(spans.map((s) => s.spec.key)).toEqual(["normele-codului-fiscal"]);
  });

  it("does not read the 2003 code or the 2003 procedure code as the 2015 acts", () => {
    expect(classifyForWatch(act("LEGE nr. 5 din 1 martie 2016 pentru modificarea Legii nr. 571/2003 privind Codul fiscal"))).toEqual([]);
    expect(classifyForWatch(act("LEGE nr. 6 din 1 martie 2016 pentru modificarea Ordonanței Guvernului nr. 92/2003 privind Codul de procedură fiscală"))).toEqual([]);
  });

  it("ignores acts from before the watched acts existed", () => {
    expect(classifyForWatch(act("LEGE nr. 7 din 1 martie 2014 pentru modificarea Codului fiscal", "LEGE", "7", 2014))).toEqual([]);
  });

  it("marks a correction notice", () => {
    expect(kinds(act("RECTIFICARE referitoare la Ordonanța de urgență a Guvernului nr. 12/2026 pentru modificarea Legii nr. 227/2015 privind Codul fiscal", "RECTIFICARE", null))).toEqual({
      "codul-fiscal": "CORRECTS",
    });
  });

  it("matches diacritic-bounded names (JavaScript \\b is ASCII-only)", () => {
    expect(kinds(act("ORDIN nr. 9 din 2 martie 2026 pentru aprobarea procedurii de aplicare a art. 92 din Codul de procedură fiscală", "ORDIN"))).toEqual({
      "codul-de-procedura-fiscala": "IMPLEMENTS",
    });
  });
});

describe("classifyForWatch: the watched acts' own records", () => {
  it("does not report a watched act's own record as an update", () => {
    expect(classifyForWatch({ actType: "COD", actNumber: null, actYear: 2015, title: "CODUL FISCAL din 8 septembrie 2015 ( Legea nr. 227/2015 )" })).toEqual([]);
    expect(classifyForWatch({ actType: "LEGE", actNumber: "227", actYear: 2015, title: "LEGE nr. 227 din 8 septembrie 2015 privind Codul fiscal" })).toEqual([]);
  });

  it("does not read the norms' text as amending the code", () => {
    const text = "Codul fiscal. (3) În situația în care impozitul pe profit aferent anului precedent se modifică";
    expect(classifyForWatch({ actType: "NORMA", actNumber: null, actYear: 2016, title: "NORME METODOLOGICE din 6 ianuarie 2016 de aplicare a Legii nr. 227/2015 privind Codul fiscal", text })).toEqual([]);
  });

  it("reports a republication of a watched act", () => {
    const [c] = classifyForWatch({ actType: "COD", actNumber: null, actYear: 2015, title: "CODUL DE PROCEDURĂ FISCALĂ din 20 iulie 2015 ( Legea nr. 207 din 20 iulie 2015 ) (republicat)" });
    expect(c).toMatchObject({ watchKey: "codul-de-procedura-fiscala", kind: "REPUBLISHES" });
    expect(c!.confidence).toBeLessThan(1);
  });
});

describe("classifyForWatch: amending formula in the text", () => {
  const oug = (text: string) =>
    classifyForWatch({ actType: "ORDONANTA_URGENTA", actNumber: "99", actYear: 2026, title: "ORDONANȚĂ DE URGENȚĂ nr. 99 din 1 decembrie 2026 privind unele măsuri fiscal-bugetare", text });

  it("finds the standard formula", () => {
    const [c] = oug(
      "Articolul I\n Legea nr. 227/2015 privind Codul fiscal, publicată în Monitorul Oficial al României, Partea I, nr. 688 din 10 septembrie 2015, cu modificările și completările ulterioare, se modifică și se completează după cum urmează:\n 1. La articolul 25 …",
    );
    expect(c).toMatchObject({ watchKey: "codul-fiscal", kind: "AMENDS", foundIn: "text" });
    expect(c!.evidence).toMatch(/^Legea nr\. 227\/2015 .* se modifică$/);
  });

  it("finds a repeal of a provision", () => {
    expect(oug("Articolul II\n Articolul 25 din Legea nr. 207/2015 privind Codul de procedură fiscală, publicată în Monitorul Oficial al României, Partea I, nr. 547 din 23 iulie 2015, se abrogă.")).toMatchObject([
      { watchKey: "codul-de-procedura-fiscala", kind: "REPEALS" },
    ]);
  });

  it("finds the norms amended through their approving decision", () => {
    expect(
      oug(
        "Articolul III\n Normele metodologice de aplicare a Legii nr. 227/2015 privind Codul fiscal, aprobate prin Hotărârea Guvernului nr. 1/2016, publicată în Monitorul Oficial al României, Partea I, nr. 22 din 13 ianuarie 2016, cu modificările și completările ulterioare, se modifică după cum urmează:",
      ),
    ).toMatchObject([{ watchKey: "normele-codului-fiscal", kind: "AMENDS" }]);
  });

  it("rejects a sentence where something else is changed", () => {
    expect(oug("Pentru antrepozitarii autorizați prevăzută la art. 364 din Codul fiscal, autorizația de destinatar înregistrat se modifică din oficiu.")).toEqual([]);
  });

  it("rejects a formula about another act", () => {
    expect(oug("Articolul 3 din Ordinul nr. 5/2020 privind aplicarea Legii nr. 227/2015 se abrogă.")).toEqual([]);
    expect(oug("potrivit Legii nr. 227/2015 privind Codul fiscal. Articolul 3 din Ordinul nr. 5/2020 se abrogă.")).toEqual([]);
  });

  it("does not span sentences or paragraphs", () => {
    expect(oug("conform Codului fiscal. (3) În situația în care impozitul se modifică")).toEqual([]);
  });

  it("ignores formulas quoted in court decisions", () => {
    const text = "Legea nr. 227/2015 privind Codul fiscal, publicată în Monitorul Oficial al României, Partea I, nr. 688 din 10 septembrie 2015, se modifică";
    expect(classifyForWatch({ actType: "DECIZIE_CCR", actNumber: "5", actYear: 2026, title: "DECIZIA nr. 5 din 1 martie 2026 referitoare la excepția de neconstituționalitate a unor dispoziții", text })).toEqual([]);
  });
});

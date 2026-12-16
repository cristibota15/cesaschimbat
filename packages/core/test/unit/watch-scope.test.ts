import { describe, expect, it } from "vitest";
import { isWatchedRecord, watchedAct, watchSearches, watchSearchYear, WATCHED_ACTS } from "../../src/watch/scope.js";
import { gazettePart } from "../../src/watch/watch-store.js";

describe("watchSearchYear", () => {
  it("searches the previous year in the first weeks of a year", () => {
    expect(watchSearchYear(new Date("2027-01-10T06:30:00Z"))).toBe(2026);
    expect(watchSearchYear(new Date("2027-02-14T06:30:00Z"))).toBe(2026);
    expect(watchSearchYear(new Date("2027-02-15T06:30:00Z"))).toBe(2027);
    expect(watchSearchYear(new Date("2026-12-15T06:30:00Z"))).toBe(2026);
  });
});

describe("watchSearches", () => {
  it("lists each search once, for the scope's year", () => {
    const qs = watchSearches("fiscal", new Date("2026-12-15T06:30:00Z"));
    expect(qs).toHaveLength(5);
    expect(new Set(qs.map((q) => JSON.stringify(q))).size).toBe(qs.length);
    expect(qs.every((q) => q.year === 2026)).toBe(true);
  });

  it("returns nothing for an unknown scope", () => {
    expect(watchSearches("penal", new Date())).toEqual([]);
  });
});

describe("isWatchedRecord", () => {
  const cf = watchedAct("codul-fiscal")!;
  const cpf = watchedAct("codul-de-procedura-fiscala")!;

  it("matches the enacting law and the code record, in both citation forms", () => {
    expect(isWatchedRecord(cf, { actType: "LEGE", actNumber: "227", actYear: 2015, title: "LEGE nr. 227 din 8 septembrie 2015 privind Codul fiscal" })).toBe(true);
    expect(isWatchedRecord(cf, { actType: "COD", actNumber: null, actYear: 2015, title: "CODUL FISCAL din 8 septembrie 2015 ( Legea nr. 227/2015 )" })).toBe(true);
    expect(isWatchedRecord(cpf, { actType: "COD", actNumber: null, actYear: 2015, title: "CODUL DE PROCEDURĂ FISCALĂ din 20 iulie 2015 ( Legea nr. 207 din 20 iulie 2015 )" })).toBe(true);
  });

  it("does not match other records of the same type and year", () => {
    expect(isWatchedRecord(cf, { actType: "COD", actNumber: null, actYear: 2015, title: "CODUL DE PROCEDURĂ FISCALĂ din 20 iulie 2015 ( Legea nr. 207/2015 )" })).toBe(false);
    expect(isWatchedRecord(cf, { actType: "COD", actNumber: null, actYear: 2003, title: "CODUL FISCAL din 22 decembrie 2003 ( Legea nr. 571/2003 )" })).toBe(false);
    expect(isWatchedRecord(cf, { actType: "LEGE", actNumber: "228", actYear: 2015, title: "LEGE nr. 228 din 8 septembrie 2015" })).toBe(false);
  });

  it("keeps keys unique", () => {
    expect(new Set(WATCHED_ACTS.map((w) => w.key)).size).toBe(WATCHED_ACTS.length);
  });
});

describe("gazettePart", () => {
  it("labels Partea I bis from the issue number and never invents a part", () => {
    expect(gazettePart({ name: "Monitorul Oficial", part: null, number: "963 bis" })).toBe("I bis");
    expect(gazettePart({ name: "Monitorul Oficial", part: "I", number: "963" })).toBe("I");
    expect(gazettePart({ name: "Monitorul Oficial", part: null, number: "963" })).toBeNull();
    expect(gazettePart({ name: "Buletinul Oficial", part: null, number: "14 bis" })).toBeNull();
  });
});

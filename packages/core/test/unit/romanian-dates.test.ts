import { describe, expect, it } from "vitest";
import {
  compareDates,
  formatIso,
  isValidCalendarDate,
  parseIsoDate,
  parseRomanianDate,
  toUtcDate,
} from "../../src/text/romanian-dates.js";

describe("parseRomanianDate", () => {
  const months = [
    "ianuarie", "februarie", "martie", "aprilie", "mai", "iunie",
    "iulie", "august", "septembrie", "octombrie", "noiembrie", "decembrie",
  ];

  it.each(months.map((m, i) => [m, i + 1] as const))("parses %s as month %i", (name, n) => {
    expect(parseRomanianDate("1", name, "2018")).toEqual({ year: 2018, month: n, day: 1 });
  });

  it("is case-insensitive", () => {
    expect(parseRomanianDate("1", "Februarie", "2018")).toEqual({ year: 2018, month: 2, day: 1 });
    expect(parseRomanianDate("1", "DECEMBRIE", "2018")?.month).toBe(12);
  });

  it("is diacritic-insensitive", () => {
    expect(parseRomanianDate("1", "ìanuarie", "2018")?.month).toBe(1);
  });

  it("trims the month name", () => {
    expect(parseRomanianDate("1", " martie ", "2018")?.month).toBe(3);
  });

  it("accepts leading-zero days", () => {
    expect(parseRomanianDate("02", "februarie", "2018")).toEqual({ year: 2018, month: 2, day: 2 });
  });

  it("rejects invalid calendar days", () => {
    expect(parseRomanianDate("31", "aprilie", "2018")).toBeNull();
    expect(parseRomanianDate("29", "februarie", "2023")).toBeNull();
    expect(parseRomanianDate("30", "februarie", "2024")).toBeNull();
    expect(parseRomanianDate("0", "mai", "2024")).toBeNull();
  });

  it("accepts a leap day", () => {
    expect(parseRomanianDate("29", "februarie", "2024")).toEqual({ year: 2024, month: 2, day: 29 });
  });

  it("returns null for unknown months", () => {
    expect(parseRomanianDate("1", "foo", "2018")).toBeNull();
    expect(parseRomanianDate("1", "", "2018")).toBeNull();
  });

  it("returns null for non-numeric day or year", () => {
    expect(parseRomanianDate("x", "mai", "2018")).toBeNull();
    expect(parseRomanianDate("1", "mai", "abc")).toBeNull();
  });
});

describe("isValidCalendarDate", () => {
  it("rejects bad months and non-integers", () => {
    expect(isValidCalendarDate({ year: 2020, month: 0, day: 1 })).toBe(false);
    expect(isValidCalendarDate({ year: 2020, month: 13, day: 1 })).toBe(false);
    expect(isValidCalendarDate({ year: 2020, month: 1, day: 1.5 })).toBe(false);
  });

  it("handles century leap rules", () => {
    expect(isValidCalendarDate({ year: 1900, month: 2, day: 29 })).toBe(false);
    expect(isValidCalendarDate({ year: 2000, month: 2, day: 29 })).toBe(true);
  });
});

describe("parseIsoDate", () => {
  it("accepts date and date-time forms", () => {
    expect(parseIsoDate("2018-02-02")).toEqual({ year: 2018, month: 2, day: 2 });
    expect(parseIsoDate("2018-02-02T00:00:00")).toEqual({ year: 2018, month: 2, day: 2 });
  });

  it("rejects invalid input", () => {
    expect(parseIsoDate("2018-13-01")).toBeNull();
    expect(parseIsoDate("2018-02-30")).toBeNull();
    expect(parseIsoDate("")).toBeNull();
    expect(parseIsoDate(null)).toBeNull();
    expect(parseIsoDate(undefined)).toBeNull();
    expect(parseIsoDate("02.02.2018")).toBeNull();
  });
});

describe("toUtcDate", () => {
  it("gives midnight UTC", () => {
    expect(toUtcDate({ year: 2018, month: 2, day: 2 }).toISOString()).toBe("2018-02-02T00:00:00.000Z");
  });
});

describe("compareDates", () => {
  const a = { year: 2018, month: 2, day: 2 };

  it("orders by year, month, then day", () => {
    expect(compareDates(a, { year: 2019, month: 1, day: 1 })).toBeLessThan(0);
    expect(compareDates(a, { year: 2018, month: 3, day: 1 })).toBeLessThan(0);
    expect(compareDates(a, { year: 2018, month: 2, day: 3 })).toBeLessThan(0);
    expect(compareDates({ year: 2018, month: 2, day: 3 }, a)).toBeGreaterThan(0);
    expect(compareDates(a, { ...a })).toBe(0);
  });
});

describe("formatIso", () => {
  it("zero-pads", () => {
    expect(formatIso({ year: 2018, month: 2, day: 2 })).toBe("2018-02-02");
    expect(formatIso({ year: 987, month: 11, day: 30 })).toBe("0987-11-30");
  });
});

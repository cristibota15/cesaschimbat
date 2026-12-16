import { foldForMatching } from "./normalize.js";

const MONTHS: Record<string, number> = {
  ianuarie: 1,
  februarie: 2,
  martie: 3,
  aprilie: 4,
  mai: 5,
  iunie: 6,
  iulie: 7,
  august: 8,
  septembrie: 9,
  octombrie: 10,
  noiembrie: 11,
  decembrie: 12,
};

/** A calendar date with no time zone. Legal dates are days, not instants. */
export interface CalendarDate {
  year: number;
  month: number;
  day: number;
}

export function isValidCalendarDate(d: CalendarDate): boolean {
  if (!Number.isInteger(d.year) || !Number.isInteger(d.month) || !Number.isInteger(d.day)) return false;
  if (d.month < 1 || d.month > 12 || d.day < 1) return false;
  const daysInMonth = new Date(Date.UTC(d.year, d.month, 0)).getUTCDate();
  return d.day <= daysInMonth;
}

/** "1 februarie 2018", "02 februarie 2018", "1 Februarie 2018". */
export function parseRomanianDate(day: string, monthName: string, year: string): CalendarDate | null {
  const month = MONTHS[foldForMatching(monthName.trim())];
  if (month === undefined) return null;
  const d: CalendarDate = { year: Number(year), month, day: Number(day) };
  return isValidCalendarDate(d) ? d : null;
}

/** ISO "YYYY-MM-DD" (optionally followed by a time part, which is ignored). */
export function parseIsoDate(value: string | null | undefined): CalendarDate | null {
  if (!value) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(value.trim());
  if (!m) return null;
  const d: CalendarDate = { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
  return isValidCalendarDate(d) ? d : null;
}

/** Midnight UTC of the calendar day; matches how Prisma maps @db.Date. */
export function toUtcDate(d: CalendarDate): Date {
  return new Date(Date.UTC(d.year, d.month - 1, d.day));
}

export function compareDates(a: CalendarDate, b: CalendarDate): number {
  return a.year - b.year || a.month - b.month || a.day - b.day;
}

export function formatIso(d: CalendarDate): string {
  return `${d.year.toString().padStart(4, "0")}-${d.month.toString().padStart(2, "0")}-${d.day
    .toString()
    .padStart(2, "0")}`;
}

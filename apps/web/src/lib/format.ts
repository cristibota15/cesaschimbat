const dateFmt = new Intl.DateTimeFormat("ro-RO", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
const localDateFmt = new Intl.DateTimeFormat("ro-RO", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/Bucharest" });
const dateTimeFmt =new Intl.DateTimeFormat("ro-RO", {
  day: "numeric",
  month: "long",
  year: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  timeZone: "Europe/Bucharest",
});
const numberFmt = new Intl.NumberFormat("ro-RO");

/** "2011-05-18" → "18 mai 2011". Date-only values are calendar dates, so they are formatted in UTC. */
export function formatDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value.length === 10 ? `${value}T00:00:00Z` : value);
  if (Number.isNaN(d.getTime())) return value;
  return value.length === 10 ? dateFmt.format(d) : localDateFmt.format(d);
}

/** An instant, shown in Romanian time: "6 decembrie 2026, 14:07". */
export function formatDateTime(value: string | null | undefined): string | null {
  if (!value) return null;
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return dateTimeFmt.format(d);
}

export function formatNumber(n: number): string {
  return numberFmt.format(n);
}

/**
 * Romanian plural for counted nouns:
 * 1 articol, 2–19 articole (and x01–x19), 20+ de articole.
 */
export function plural(n: number, one: string, few: string, many = `de ${few}`): string {
  const abs = Math.abs(n);
  if (abs === 1) return `${formatNumber(n)} ${one}`;
  const rest = abs % 100;
  if (abs === 0 || (rest >= 1 && rest <= 19)) return `${formatNumber(n)} ${few}`;
  return `${formatNumber(n)} ${many}`;
}

export function publicationLabel(p: { name: string; part: string | null; number: string | null; date: string | null } | null): string | null {
  if (!p) return null;
  const parts = [p.name];
  if (p.part) parts.push(`Partea ${p.part}`);
  let s = parts.join(", ");
  if (p.number) s += ` nr. ${p.number}`;
  const d = formatDate(p.date);
  if (d) s += ` din ${d}`;
  return s;
}

/** Host and path of a source URL, for display next to the link. */
export function shortUrl(url: string): string {
  try {
    const u = new URL(url);
    return `${u.host}${u.pathname}`;
  } catch {
    return url;
  }
}

const weekdayFmt = new Intl.DateTimeFormat("ro-RO", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

/** "2026-12-24" → "Joi, 24 decembrie 2026". */
export function formatWeekday(date: string): string {
  const s = weekdayFmt.format(new Date(`${date}T00:00:00Z`));
  return s.charAt(0).toLocaleUpperCase("ro-RO") + s.slice(1);
}

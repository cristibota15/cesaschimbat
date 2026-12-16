import type { ActType } from "@lege/db";
import type { SearchQuery } from "../providers/types.js";

/**
 * Watched acts: a short, curated list of acts followed closely for updates
 * published in Monitorul Oficial (Partea I and Partea I bis). The first scope
 * is the one accountants use daily. Civil and criminal codes come later.
 *
 * Everything here is written by hand. Patterns are deliberately narrow: a
 * missed update is caught by people reading the feed; a wrong one misleads them.
 */

export interface WatchedRecordLocator {
  actType: ActType;
  /** Null for code/norm text records, which the portal stores without a number. */
  number: string | null;
  year: number;
  /** Required for records without a number: the title must match. */
  titlePattern?: RegExp;
}

export interface WatchedActSpec {
  key: string;
  scope: string;
  commonName: string;
  /** How the act is cited in full. */
  citation: string;
  /**
   * The act's own records on legislatie.just.ro: the enacting act and the
   * separate text record the portal keeps for codes and norms.
   */
  records: WatchedRecordLocator[];
  /**
   * How other acts name it. Each pattern must name this act and no other one;
   * `exclude` rejects a match when the text right before it names an older act
   * of the same name (e.g. the 2003 Codul fiscal, Legea nr. 571/2003).
   */
  mentions: Array<{ pattern: RegExp; confidence: number; exclude?: RegExp }>;
  /** legislatie.just.ro searches that find acts touching it in a given year. */
  searches: (year: number) => SearchQuery[];
  /**
   * Searches that bring in the act's own records. SearchAn is a lower bound and
   * results come roughly in DataVigoare order, so the first pages hold them.
   */
  seeds: SearchQuery[];
}

export const FISCAL_SCOPE = "fiscal";

const CF = String.raw`227\s*\/\s*2015`;
const CPF = String.raw`207\s*\/\s*2015`;
/** "nr. 227/2015" or "nr. 227 din 8 septembrie 2015", as code records cite their enacting law. */
const cite = (n: number, y: number) => String.raw`nr\.\s*${n}\s*(?:\/\s*|\s+din\s+\d{1,2}\s+\p{L}+\s+)${y}\b`;
const NORMS =
  String.raw`Normel(?:e|or)\s+metodologice\s+de\s+aplicare\s+a\s+Legii\s+nr\.\s*${CF}(?:\s+privind\s+Codul\s+fiscal)?` +
  String.raw`(?:\s*,\s*aprobate\s+prin\s+Hot[ăa]r[âa]rea\s+Guvernului\s+nr\.\s*1\s*\/\s*2016)?`;

export const WATCHED_ACTS: readonly WatchedActSpec[] = [
  {
    key: "normele-codului-fiscal",
    scope: FISCAL_SCOPE,
    commonName: "Normele metodologice de aplicare a Codului fiscal",
    citation: "Hotărârea Guvernului nr. 1/2016",
    records: [
      { actType: "HOTARARE_GUVERN", number: "1", year: 2016 },
      { actType: "NORMA", number: null, year: 2016, titlePattern: new RegExp(String.raw`de\s+aplicare\s+a\s+Legii\s+${cite(227, 2015)}`, "iu") },
    ],
    // Listed before Codul fiscal: its long name contains "Legii nr. 227/2015",
    // and that part must count as a mention of the norms, not of the code.
    mentions: [
      { pattern: new RegExp(NORMS, "giu"), confidence: 0.9 },
      { pattern: /Hot[ăa]r[âa]r(?:ea|ii)\s+Guvernului\s+nr\.\s*1\s*\/\s*2016\b/giu, confidence: 0.9 },
    ],
    searches: (year) => [{ text: "Hotărârea Guvernului nr. 1/2016", year }],
    seeds: [{ title: "Normele metodologice de aplicare a Legii nr. 227/2015", year: 2016 }],
  },
  {
    key: "codul-fiscal",
    scope: FISCAL_SCOPE,
    commonName: "Codul fiscal",
    citation: "Legea nr. 227/2015",
    records: [
      { actType: "LEGE", number: "227", year: 2015 },
      { actType: "COD", number: null, year: 2015, titlePattern: new RegExp(String.raw`^CODUL FISCAL\b[\s\S]*\b${cite(227, 2015)}`, "iu") },
    ],
    mentions: [
      { pattern: new RegExp(String.raw`\bLeg(?:ea|ii)\s+nr\.\s*${CF}\b`, "giu"), confidence: 0.9 },
      // The bare name, in acts from 2016 on, means the 2015 code; still less certain.
      { pattern: /\bCodul(?:ui)?\s+fiscal\b/giu, confidence: 0.8, exclude: /571\s*\/\s*2003[^.;]{0,40}$/u },
    ],
    searches: (year) => [
      { title: "Codul fiscal", year },
      { text: "Legea nr. 227/2015", year },
    ],
    seeds: [{ title: "Codul fiscal", year: 2015 }],
  },
  {
    key: "codul-de-procedura-fiscala",
    scope: FISCAL_SCOPE,
    commonName: "Codul de procedură fiscală",
    citation: "Legea nr. 207/2015",
    records: [
      { actType: "LEGE", number: "207", year: 2015 },
      { actType: "COD", number: null, year: 2015, titlePattern: new RegExp(String.raw`^CODUL DE PROCEDUR[ĂA] FISCAL[ĂA](?!\p{L})[\s\S]*\b${cite(207, 2015)}`, "iu") },
    ],
    mentions: [
      { pattern: new RegExp(String.raw`\bLeg(?:ea|ii)\s+nr\.\s*${CPF}\b`, "giu"), confidence: 0.9 },
      // The 2003 code was Ordonanța Guvernului nr. 92/2003.
      { pattern: /\bCodul(?:ui)?\s+de\s+procedur[ăa]\s+fiscal[ăa](?!\p{L})/giu, confidence: 0.8, exclude: /92\s*\/\s*2003[^.;]{0,40}$/u },
    ],
    searches: (year) => [
      { title: "procedură fiscală", year },
      { text: "Legea nr. 207/2015", year },
    ],
    seeds: [{ title: "Codul de procedură fiscală", year: 2015 }],
  },
];

export function watchedActsInScope(scope: string): WatchedActSpec[] {
  return WATCHED_ACTS.filter((w) => w.scope === scope);
}

export function watchedAct(key: string): WatchedActSpec | undefined {
  return WATCHED_ACTS.find((w) => w.key === key);
}

/**
 * Year to pass as SearchAn. It is a lower bound on the record's DataVigoare
 * year (verified 2026-12-15, DATA_SOURCES.md), so in the first weeks of a year
 * the previous year is searched too, to catch late-December publications.
 */
export function watchSearchYear(now: Date, overlapDays = 45): number {
  return new Date(now.getTime() - overlapDays * 86_400_000).getUTCFullYear();
}

/** The legislatie.just.ro searches for a scope, de-duplicated. */
export function watchSearches(scope: string, now: Date): SearchQuery[] {
  const year = watchSearchYear(now);
  const seen = new Set<string>();
  const out: SearchQuery[] = [];
  for (const w of watchedActsInScope(scope)) {
    for (const q of w.searches(year)) {
      const k = JSON.stringify(q);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(q);
    }
  }
  return out;
}

export function isWatchedRecord(spec: WatchedActSpec, act: { actType: ActType; actNumber: string | null; actYear: number | null; title: string }): boolean {
  return spec.records.some(
    (r) =>
      r.actType === act.actType &&
      r.year === act.actYear &&
      (r.number === null ? act.actNumber === null || act.actNumber === "0" : r.number === act.actNumber) &&
      (!r.titlePattern || r.titlePattern.test(act.title)),
  );
}

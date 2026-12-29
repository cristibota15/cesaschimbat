import type { ActType, RelationshipKind } from "@lege/db";
import { findAmendmentSections, parseInstruction, provisionLabel, type AmendmentInstruction, type InstructionOp } from "../amendments/instructions.js";

/**
 * What an act published in Monitorul Oficial does to other acts: which one it
 * amends, repeals, approves or applies, and which provisions change. Read
 * from the title and, when it has arrived, from the text. Pure functions;
 * parser hints, never legal statements: pages show them as such and link to
 * the source.
 */

export interface ActRef {
  /** For display, in the nominative: "Legea nr. 95/2006". */
  name: string;
  /** "Codul penal" when the act is a code; otherwise null. */
  commonName: string | null;
  /** "reforma în domeniul sănătății" when the citation says what the act is about. */
  subject: string | null;
  actType: ActType | null;
  number: string;
  year: number;
  index: number;
  end: number;
}

export interface DayLinkChange {
  op: InstructionOp;
  /** "art. 331 alin. (6)". */
  label: string;
  newText: string | null;
}

export type DayLinkKind = Extract<RelationshipKind, "AMENDS" | "REPEALS" | "APPROVES" | "IMPLEMENTS" | "CORRECTS"> | "INTERPRETS";

export interface DayLink {
  kind: DayLinkKind;
  name: string;
  commonName: string | null;
  subject: string | null;
  actType: ActType | null;
  number: string;
  year: number;
  foundIn: "title" | "text";
  changes: DayLinkChange[];
}

const MONTHS = "ianuarie|februarie|martie|aprilie|mai|iunie|iulie|august|septembrie|octombrie|noiembrie|decembrie";

/** Codes people know by name, by the law that adopted them. */
const COMMON_NAMES: Record<string, string> = {
  "LEGE|287|2009": "Codul civil",
  "LEGE|134|2010": "Codul de procedură civilă",
  "LEGE|286|2009": "Codul penal",
  "LEGE|135|2010": "Codul de procedură penală",
  "LEGE|53|2003": "Codul muncii",
  "LEGE|227|2015": "Codul fiscal",
  "LEGE|207|2015": "Codul de procedură fiscală",
  "HOTARARE_GUVERN|1|2016": "Normele Codului fiscal",
  "ORDONANTA_URGENTA|57|2019": "Codul administrativ",
  "ORDONANTA_URGENTA|195|2002": "Codul rutier",
  "LEGE|46|2008": "Codul silvic (2008)",
  "LEGE|331|2024": "Codul silvic",
  "LEGE|85|2014": "Legea insolvenței",
  "LEGE|31|1990": "Legea societăților",
};

const CODES = Object.entries(COMMON_NAMES).filter(([k, name]) => name.startsWith("Codul ") && !name.includes("(") && k.startsWith("LEGE|"));
const CODE_NAME = /(?<!\p{L})Codul(?:ui)?\s+(de procedură civilă|de procedură penală|de procedură fiscală|civil|penal|muncii|fiscal)(?!\p{L})/giu;

/** [as written, nominative, type]. Longest first. */
const NOUNS: Array<[string, string, ActType | null]> = [
  ["Ordonan[țţt](?:a|ei) de urgen[țţt][aăe](?: a Guvernului)?(?: Rom[âa]niei)?", "Ordonanța de urgență a Guvernului", "ORDONANTA_URGENTA"],
  ["Ordonan[țţt](?:a|ei)(?: Guvernului)?(?: Rom[âa]niei)?", "Ordonanța Guvernului", "ORDONANTA"],
  ["Hot[ăa]r[âîa]r(?:ea|ii) Guvernului(?: Rom[âa]niei)?", "Hotărârea Guvernului", "HOTARARE_GUVERN"],
  ["Legii|Legea", "Legea", "LEGE"],
  ["Decretului-lege|Decretul-lege", "Decretul-lege", "DECRET_LEGE"],
  ["Decretului|Decretul", "Decretul", "DECRET"],
  // Followed by the issuer: "Ordinului ministrului sănătății nr. 1.301/2007".
  ["Ordinului|Ordinul", "Ordinul", "ORDIN"],
  ["Hot[ăa]r[âîa]r(?:ea|ii)", "Hotărârea", "HOTARARE"],
  ["Regulamentului|Regulamentul", "Regulamentul", "REGULAMENT"],
  ["Norm(?:a|ei)", "Norma", "NORMA"],
  ["Instruc[țţt]iun(?:ea|ii)", "Instrucțiunea", "INSTRUCTIUNI"],
  ["Decizi(?:a|ei)", "Decizia", "DECIZIE"],
];

const NUM = String.raw`(?:[A-Z]{1,4}[.\-]?\s?)?\d[\d.]*`;
/** Words between the noun and the number: the issuer ("Ordinului ministrului sănătății nr. …") or a law's own name ("Legea societăților nr. 31/1990"). */
const BETWEEN = String.raw`(?<between>(?:\s+(?!nr\.|privind\s|pentru\s|aprobat|Leg(?:ea|ii)\s|Ordonan|Codul)[^\s;:()]+){0,30}?)`;
// "53/2003", "1.072/2009", "397/836/2018" (joint orders), "382 din 31 mai 1991".
const NUMBER = String.raw`nr\.\s*(?<number>${NUM}(?:/${NUM})*?)\s*(?:/\s*(?<slash>(?:18|19|20)\d{2})(?!\d)|din\s+\d{1,2}\s+(?:${MONTHS})\s+(?<dated>\d{4}))`;
const REFERENCE = new RegExp(`(?<!\\p{L})(?:${NOUNS.map(([src], i) => `(?<n${i}>${src})`).join("|")})${BETWEEN}\\s+${NUMBER}`, "gu");

function subjectAfter(text: string, end: number): string | null {
  const m = /^\s*(?:,\s*)?(?:-\s*)?(?:privind|pentru|referitoare la)\s+([^,;()]{4,140}?)(?=\s*(?:,|;|\(|\)|$|\s(?:publicat|republicat|precum și|și a(?:le)? |și pentru|prevăzut|cu modific)))/u.exec(text.slice(end, end + 200));
  const subject = m?.[1]!.replace(/["„”]/gu, "").trim();
  // Cut short at a comma: a single word says nothing.
  return subject && subject.length >= 14 ? subject : subject && /^Codul/u.test(subject) ? subject : null;
}

/** Every numbered act a text names, in order. */
export function namedActs(text: string): ActRef[] {
  const out: ActRef[] = [];
  for (const m of text.matchAll(REFERENCE)) {
    const g = m.groups!;
    const i = NOUNS.findIndex((_, k) => g[`n${k}`]);
    const [, noun, actType] = NOUNS[i]!;
    const issuer = (g["between"] ?? "").replace(/\s+/gu, " ").trim();
    // Laws, ordinances and government decisions have no issuer in between; a law may carry a short name.
    if (issuer && i <= 5 && !(actType === "LEGE" && issuer.split(" ").length <= 5 && !issuer.includes(","))) continue;
    const year = Number(g["slash"] ?? g["dated"]);
    const number = g["number"]!.replace(/\s/gu, "").replace(/\.(?=\d{3}(?:\D|$))/gu, "").replace(/\.$/u, "");
    if (year < 1860 || year > 2100) continue;
    const at = m.index ?? 0;
    const shown = g["number"]!.replace(/\s/gu, "");
    out.push({
      name: `${noun}${issuer ? ` ${issuer}` : ""} nr. ${shown}/${year}`,
      commonName: (actType && COMMON_NAMES[`${actType}|${number}|${year}`]) ?? null,
      subject: subjectAfter(text, at + m[0].length),
      actType,
      number,
      year,
      index: at,
      end: at + m[0].length,
    });
  }
  // Codes cited by name alone: "art. 163 din Codul de procedură civilă".
  for (const m of text.matchAll(CODE_NAME)) {
    const at = m.index ?? 0;
    const end = at + m[0].length;
    // The name after a numbered law is that law's own; "din 1968" is an older code.
    if (/(?:privind|-|–)\s*$/u.test(text.slice(0, at)) || /^\s*(?:din|de la)\s+(?:\d{1,2}\s+\p{L}+\s+)?1[89]/u.test(text.slice(end)) || /^\s*(?:român\s|Carol|vamal)/u.test(text.slice(end))) continue;
    const code = CODES.find(([, name]) => name.toLowerCase().endsWith(m[1]!.toLowerCase().replace(/\s+/gu, " ")) && name.length === `Codul ${m[1]!}`.length);
    if (!code) continue;
    const [actType, number, year] = code[0].split("|") as [ActType, string, string];
    out.push({ name: `Legea nr. ${number}/${year}`, commonName: code[1], subject: null, actType, number, year: Number(year), index: at, end });
  }
  return out.sort((a, b) => a.index - b.index);
}

const VERBS: Array<[RegExp, DayLinkKind]> = [
  [/(?:modificarea|completarea|prorogarea|suspendarea)(?:\s*(?:,|și)\s*(?:modificarea|completarea|abrogarea))*(?!\p{L})/giu, "AMENDS"],
  [/(?:abrogarea|încetarea aplicabilității)(?!\p{L})/giu, "REPEALS"],
  [/(?:aprobarea|respingerea)(?!\p{L})/giu, "APPROVES"],
  [/(?:punerea în aplicare|punere în aplicare|de aplicare|aplicarea)(?!\p{L})/giu, "IMPLEMENTS"],
  [/(?:rectificarea|rectificare)(?!\p{L})/giu, "CORRECTS"],
];
/** What may stand between two acts under one verb: "Legii nr. A și a Legii nr. B". */
const JOINED = /^(?:\s*(?:privind|-|–)\s[^;]{0,120}?)?\s*(?:,|și|precum și|,\s*precum și)\s*(?:pentru\s+)?(?:a|ale|al)?\s*(?:unor\s+)?(?:(?:art|alin|lit|pct|anex)\S*\s[^;]{0,60}?\s(?:din|la)\s+)?$/iu;

type Self = { actType: ActType; actNumber: string | null; actYear: number | null };

/** Links the title states. */
export function titleLinks(rawTitle: string, self: Self): DayLink[] {
  const text = rawTitle.replace(/\s+/gu, " ");
  // A promulgation decree quotes the title of the law it promulgates; the law has its own entry.
  if (self.actType === "DECRET" && /promulg/iu.test(text)) return [];
  const refs = namedActs(text).filter((r) => !isSelf(r, self));
  const verbs = VERBS.flatMap(([re, kind]) => [...text.matchAll(re)].map((v) => ({ kind, at: v.index ?? 0, end: (v.index ?? 0) + v[0].length }))).sort((a, b) => a.at - b.at);
  const court = self.actType === "DECIZIE_CCR" || (self.actType === "DECIZIE" && /neconstituțional|recurs(?:ul)? în interesul legii|chestiun\S* de drept|(?:referitoare la|privind|cu privire la)\s+(?:interpretarea|aplicarea)/iu.test(text));
  if (court) return merge(refs.slice(0, 3).map((r) => link(r, "INTERPRETS", "title")));

  const out: DayLink[] = [];
  let prev: { ref: ActRef; kind: DayLinkKind; amendsNorms: boolean } | null = null;
  for (const ref of refs) {
    const gap = prev ? text.slice(prev.ref.end, ref.index) : "";
    // "modificarea Normelor de aplicare a Legii nr. X, aprobate prin Hotărârea Guvernului nr. Y": the act changed is Y.
    if (prev && /aprobat\S*\s+prin\s+$/iu.test(gap) && gap.length < 120) {
      const kind: DayLinkKind = prev.amendsNorms ? "AMENDS" : prev.kind;
      out[out.length - 1] = link(ref, kind, "title");
      prev = { ref, kind, amendsNorms: false };
      continue;
    }
    const own = verbs.filter((v) => {
      if (v.end > ref.index || (prev && v.at < prev.ref.end) || ref.index - v.end > 200) return false;
      // The verb must be this act's own: before any act is named, or added with "precum și" / "și pentru".
      return !refs.some((r) => r.index < v.at) || /(?:precum și|și)\s+(?:pentru\s+)?$/iu.test(text.slice(0, v.at));
    });
    const verb = own.at(-1);
    let kind: DayLinkKind | null = null;
    let amendsNorms = false;
    if (verb) {
      kind = verb.kind;
      amendsNorms = kind === "IMPLEMENTS" && own.some((v) => v.kind === "AMENDS");
      // "aprobarea Procedurii … prevăzute la art. 25 din Legea nr. X" approves the procedure, under law X.
      if (kind === "APPROVES" && ref.index - verb.end > 12) kind = "IMPLEMENTS";
    } else if (prev && JOINED.test(gap)) kind = prev.kind;
    if (!kind && self.actType === "RECTIFICARE" && !out.length) kind = "CORRECTS";
    if (!kind) continue;
    out.push(link(ref, kind, "title"));
    prev = { ref, kind, amendsNorms };
  }
  return merge(out);
}

function isSelf(r: ActRef, self: Self): boolean {
  return r.number === self.actNumber && r.year === self.actYear && r.actType === self.actType;
}

function link(r: ActRef, kind: DayLinkKind, foundIn: "title" | "text", changes: DayLinkChange[] = []): DayLink {
  return { kind, name: r.name, commonName: r.commonName, subject: r.subject, actType: r.actType, number: r.number, year: r.year, foundIn, changes };
}

const key = (l: { actType: ActType | null; number: string; year: number }) => `${l.actType}|${l.number}|${l.year}`;

/** One entry per act and relation; an act both amended and named otherwise keeps the stronger relation. */
function merge(links: DayLink[]): DayLink[] {
  const order: DayLinkKind[] = ["AMENDS", "REPEALS", "CORRECTS", "APPROVES", "IMPLEMENTS", "INTERPRETS"];
  const map = new Map<string, DayLink>();
  for (const l of links) {
    const have = map.get(key(l));
    if (!have) {
      map.set(key(l), { ...l, changes: [...l.changes] });
      continue;
    }
    if (order.indexOf(l.kind) < order.indexOf(have.kind)) have.kind = l.kind;
    if (l.foundIn === "title") have.foundIn = "title";
    have.subject ??= l.subject;
    have.changes.push(...l.changes);
  }
  return [...map.values()];
}

/** "Articolul XVIII, alineatul (2)": provisionLabel() knows only arabic article numbers. */
function change(i: AmendmentInstruction): DayLinkChange {
  const named = i.target.article ? null : /(?:[Aa]rticolul(?:ui)?|art\.)\s+([IVXLC]+(?:\^\d+)?|\d+(?:\^\d+)?)(?!\p{L})/u.exec(i.instruction)?.[1];
  // "Alineatul (6) al articolului 248": the paragraph may open the sentence.
  const paragraph = named && !i.target.paragraphs.length ? /^Alineatul\s+(\(\d+(?:\^\d+)?\))/u.exec(i.instruction)?.[1] : null;
  const within = provisionLabel(i.target);
  const rest = paragraph ? `alin. ${paragraph}` : within === "act" ? "" : within;
  return { op: i.op, label: [named ? `art. ${named}` : "", rest].filter(Boolean).join(" ") || "text", newText: i.newText };
}

/** Acts that amend others usually have roman articles; "omnibus" ordinances number them 1, 2, 3… */
function numberedInArabic(text: string): boolean {
  const first = /(?:^|\s)Articolul\s+(\d+|[IVXLC]+)\s/u.exec(text)?.[1];
  return !!first && /^\d/u.test(first);
}

/** Words an article opens with when it changes another act, up to that act's citation. */
const AMENDING_OPENING = /^(?:\(1\)\s+)?(?:La|După|Articol\S*|Alineat\S*|Liter\S*|Punct\S*|Titlu\S*|Capitol\S*|Anex\S*|Termen\S*|Aplicarea|Prevederile|Dispozițiile|Aplicabilitatea)\s[^;]{0,220}?$/u;
const CHANGE_VERB = /\sse\s+(?:modific|complet|abrog|prorog|suspend|înlocui|introduc)\S*/u;

/**
 * The same as findAmendmentSections, for articles numbered 1, 2, 3…. An
 * article counts only when its first words cite the act it changes, so the
 * act's own provisions, and articles quoted as new text, are left out.
 */
function arabicSections(text: string): Array<{ header: string; instructions: AmendmentInstruction[] }> {
  const heads = [...text.matchAll(/(?<=^|\s)Articolul\s+(\d+)\s+/gu)]
    .map((m) => ({ n: Number(m[1]), at: m.index ?? 0, bodyAt: (m.index ?? 0) + m[0].length }))
    // Quoted: "va avea următorul cuprins: Articolul 11 …"; cited: "Articolul 25 din Legea …", "Articolul 11 se modifică".
    .filter((h) => !/cuprins\s*:\s*[„"]?$/u.test(text.slice(Math.max(0, h.at - 14), h.at)) && !/^(?:din|se\s|,|alin|la\s)/u.test(text.slice(h.bodyAt, h.bodyAt + 6)));
  const out: Array<{ header: string; instructions: AmendmentInstruction[] }> = [];
  for (const h of heads) {
    const next = heads.find((x) => x.at > h.at && x.n === h.n + 1);
    const body = text.slice(h.bodyAt, next?.at ?? text.length).trim();
    const opening = body.slice(0, 1200);
    const ref = namedActs(opening)[0];
    if (!ref) continue;
    const lead = opening.slice(0, ref.index);
    if (!/^(?:\(1\)\s+)?$/u.test(lead) && !AMENDING_OPENING.test(lead)) continue;
    const verb = CHANGE_VERB.exec(opening.slice(ref.end));
    if (!verb) continue;
    const bare = body.replace(/^\(1\)\s+/u, "");
    const [section] = findAmendmentSections(`Articolul I ${bare}`, () => true);
    // The citation stops before the verb: what follows may name other acts.
    const header = opening.slice(0, ref.end + verb.index);
    if (section && namedActs(section.header).some((r) => r.number === ref.number && r.year === ref.year)) {
      out.push({ header, instructions: section.instructions });
      continue;
    }
    const one = parseInstruction(bare, null, null);
    out.push({ header, instructions: one ? [one] : [] });
  }
  return out;
}

const REPEAL_CLAUSE = /(?:intrării în vigoare|prezent(?:ei|ului|a|ul))[^.;]{0,160}?\s(?:se abrogă|își încetează aplicabilitatea)\s*:?\s*/giu;

/** Links the text states: "Articolul I Legea nr. … se modifică după cum urmează" and "se abrogă Ordinul …". */
export function textLinks(rawText: string, self: Self): DayLink[] {
  const text = rawText.replace(/\s+/gu, " ");
  const out: DayLink[] = [];
  const sections = numberedInArabic(text) ? arabicSections(text) : findAmendmentSections(text, () => true);
  for (const section of sections) {
    const ref = namedActs(section.header).find((r) => !isSelf(r, self));
    if (!ref) continue;
    out.push(link(ref, "AMENDS", "text", section.instructions.map(change)));
  }
  for (const m of text.matchAll(REPEAL_CLAUSE)) {
    const start = (m.index ?? 0) + m[0].length;
    const window = text.slice(start, start + 600);
    let end = 0;
    for (const ref of namedActs(window)) {
      const gap = window.slice(end, ref.index);
      // The list ends where a new sentence or provision begins.
      if (gap.length > 220 || /\bArticolul\s+(?:\d|[IVX])/u.test(gap)) break;
      const partial = /(?:^|[\s,;(])(?:art\.|articol|alin|lit\.|pct\.|punct|capitol|titlul|secțiunea|anex)/iu.test(gap.slice(-120));
      if (!isSelf(ref, self)) out.push(link(ref, partial ? "AMENDS" : "REPEALS", "text"));
      end = ref.end;
    }
  }
  return merge(out);
}

export function actLinks(args: Self & { title: string; text?: string | null }): DayLink[] {
  const fromTitle = titleLinks(args.title, args);
  // Court decisions and decrees quote other acts at length; their text changes nothing.
  if (!args.text || args.actType === "DECIZIE_CCR" || args.actType === "DECRET") return fromTitle;
  const fromText = textLinks(args.text, args);
  return merge([...fromTitle, ...fromText]);
}

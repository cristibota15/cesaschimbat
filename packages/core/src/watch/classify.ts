import type { ActType, WatchMatchKind } from "@lege/db";
import { isWatchedRecord, WATCHED_ACTS, type WatchedActSpec } from "./scope.js";

/**
 * Reads how an act relates to the watched acts, from its title first and,
 * failing that, from the amending formula in its text ("Legea nr. 227/2015
 * ..., se modifică și se completează după cum urmează"). The output is a hint
 * (confidence < 1) for people and alerts; it never changes any stored text.
 *
 * Bump WATCH_RULES_VERSION whenever the output for some input can change: the
 * classification job then re-reads every act.
 */
export const WATCH_RULES_VERSION = 1;

export interface ClassifiableAct {
  actType: ActType;
  actNumber: string | null;
  actYear: number | null;
  title: string;
  /** Current text; optional because the title alone often decides. */
  text?: string | null;
  /** The record is a republication of its act. */
  republication?: boolean;
}

export interface WatchClassification {
  watchKey: string;
  kind: WatchMatchKind;
  confidence: number;
  foundIn: "title" | "text";
  evidence: string;
}

interface Span {
  spec: WatchedActSpec;
  start: number;
  end: number;
  confidence: number;
}

/**
 * Mentions of every watched act in a text. Specs are read in WATCHED_ACTS
 * order and a later spec cannot claim text an earlier one already matched:
 * "Normele metodologice de aplicare a Legii nr. 227/2015" names the norms,
 * not the code.
 */
export function findMentions(text: string, specs: readonly WatchedActSpec[] = WATCHED_ACTS): Span[] {
  const spans: Span[] = [];
  for (const spec of specs) {
    for (const m of spec.mentions) {
      for (const hit of text.matchAll(m.pattern)) {
        const start = hit.index ?? 0;
        const end = start + hit[0].length;
        if (spans.some((s) => start < s.end && end > s.start)) continue;
        if (m.exclude && m.exclude.test(text.slice(Math.max(0, start - 80), start))) continue;
        spans.push({ spec, start, end, confidence: m.confidence });
      }
    }
  }
  return spans.sort((a, b) => a.start - b.start);
}

const VERBS: Array<[RegExp, WatchMatchKind]> = [
  [/(?<!\p{L})(?:modific[ăa]r(?:ea|ii)|complet[ăa]r(?:ea|ii)|prorog[ăa]r(?:ea|ii)|suspend[ăa]r(?:ea|ii))(?!\p{L})/giu, "AMENDS"],
  [/(?<!\p{L})abrog[ăa]r(?:ea|ii)(?!\p{L})/giu, "REPEALS"],
  [/(?<!\p{L})(?:interpret[ăa]r(?:ea|ii)|excep[țţt]i(?:a|ei)\s+de\s+neconstitu[țţt]ionalitate|neconstitu[țţt]ionalit[ăa][țţt]ii)(?!\p{L})/giu, "INTERPRETS"],
  [/(?<!\p{L})(?:aplic[ăa]r(?:ea|ii)|de\s+aplicare|punere(?:a)?\s+[îi]n\s+aplicare|aprob[ăa]r(?:ea|ii)|stabilir(?:ea|ii)|în\s+temeiul|în\s+aplicarea)(?!\p{L})/giu, "IMPLEMENTS"],
];

// A different act named between the verb and our mention: the verb is about that act.
// (Other watched acts count: "Normele ... de aplicare a Legii nr. 227/2015" is not the code.)
const OTHER_ACT =
  /(?<!\p{L})(?:O\.\s?U\.\s?G\.|O\.\s?G\.|H\.\s?G\.|Legea|Legii|Ordonan[țţt]\p{L}*|Hot[ăa]r[âa]r\p{L}*|Ordin(?:ul|ului)|Decizi\p{L}*|Decret\p{L}*|Codul(?:ui)?|Regulament\p{L}*|Norm(?:ele|elor)|Procedur(?:a|ii))(?!\p{L})/iu;

const REPUBLISHED = /\(\s*\*?\s*republicat[ăa]?\s*\*?\s*\)/iu;
const PROMULGATION = /(?<!\p{L})promulg[ăa]r(?:ea|ii)(?!\p{L})/iu;
const CORRECTION_HEAD = /^\s*rectificare\b/iu;
const TEXT_AMENDMENT = /(?<!\p{L})se\s+(?:modific[ăa]|completeaz[ăa]|abrog[ăa])(?!\p{L})/giu;

const FACTOR: Record<WatchMatchKind, number> = {
  AMENDS: 1,
  REPEALS: 1,
  CORRECTS: 1,
  INTERPRETS: 1,
  REPUBLISHES: 1,
  IMPLEMENTS: 0.85,
  MENTIONS: 0.6,
};

function round(n: number): number {
  return Math.round(Math.min(0.95, n) * 100) / 100;
}

/** The text between two offsets with this spec's own mentions removed (other watched acts stay visible). */
function outsideOwnSpans(text: string, from: number, to: number, spans: Span[], spec: WatchedActSpec): string {
  let out = "";
  for (let i = from; i < to; i++) if (!spans.some((s) => s.spec === spec && i >= s.start && i < s.end)) out += text[i];
  return out;
}

const HEADING_END = /\bdin\s+\d{1,2}\s+\p{L}+\s+\d{4}/u;
const LEADING_TYPE = /^\s*\p{L}+(?:\s+de\s+urgen[țţt][ăa])?(?:\s+a\s+Guvernului)?/iu;
const COORDINATION = /(?:^|\s|,)(?:și|si|precum\s+și)\s+(?:pentru|privind)\s/iu;
// "aprobarea Ordonanței [de urgență a] Guvernului nr. 4/2022 pentru " right before the amending verb.
const APPROVED_ORDINANCE = /^\s*Ordonan[țţt](?:ei|a)\s+(?:de\s+urgen[țţt][ăa]\s+a\s+)?Guvernului(?:\s+Rom[âa]niei)?\s+nr\.\s*[\d.]+\s*\/\s*\d{4}\s+(?:pentru|privind)\s+$/iu;

/**
 * The other act whose quoted title holds `verb`: the last act named after the heading and
 * before the verb, with no "și pentru" between them (that would make the verb the act's own again).
 */
function quotedTitleBefore(title: string, verb: { at: number }, spans: Span[], spec: WatchedActSpec): { at: number } | null {
  // After "ORDIN nr. 5 din 1 aprilie 2026"; a Monitorul Oficial listing has no heading, only the type ("Ordonanță de urgență pentru ...").
  const heading = HEADING_END.exec(title) ?? LEADING_TYPE.exec(title);
  const from = heading ? heading.index + heading[0].length : 0;
  let last: number | null = null;
  const re = new RegExp(OTHER_ACT.source, "giu");
  for (const m of title.slice(from, verb.at).matchAll(re)) {
    const at = from + (m.index ?? 0);
    if (spans.some((s) => s.spec === spec && at >= s.start && at < s.end)) continue;
    last = at;
  }
  if (last === null || COORDINATION.test(title.slice(last, verb.at))) return null;
  return { at: last };
}

// Decisions name the provisions they rule on; any verbs after that belong to the acts they quote.
const DECISION_HEAD = /^\s*decizi[ae]\b/iu;
const ANNULMENT = /(?<!\p{L})anul[ăa]r(?:ea|ii)(?!\p{L})/iu;

function classifyTitle(title: string, spans: Span[], actType: ActType): Map<string, WatchClassification> {
  const out = new Map<string, WatchClassification>();
  const verbs: Array<{ at: number; end: number; kind: WatchMatchKind }> = [];
  for (const [re, kind] of VERBS) for (const v of title.matchAll(re)) verbs.push({ at: v.index ?? 0, end: (v.index ?? 0) + v[0].length, kind });
  const correction = CORRECTION_HEAD.test(title);
  const decision = actType === "DECIZIE" || actType === "DECIZIE_CCR" || DECISION_HEAD.test(title);

  for (const span of spans) {
    let kind: WatchMatchKind = "MENTIONS";
    let factor = 1;
    const before = title.slice(0, span.start);
    if (correction) kind = "CORRECTS";
    else if (decision) {
      // A court annulling part of the act changes it; any other decision naming it rules on how it applies.
      kind = ANNULMENT.test(before) ? "REPEALS" : "INTERPRETS";
      factor = kind === "REPEALS" ? 0.85 : 1;
    } else if (PROMULGATION.test(before)) kind = "MENTIONS";
    else {
      const verb = verbs.filter((v) => v.end <= span.start).sort((a, b) => b.at - a.at)[0];
      if (verb) {
        const quoting = quotedTitleBefore(title, verb, spans, span.spec);
        if (quoting) {
          // "... prevăzute la art. IV din Ordonanța de urgență nr. 78/2024 pentru modificarea ... Legii nr. 227/2015":
          // the verb is in the quoted title of another act; ours is only cited through it.
          const own = verbs.filter((v) => v.end <= quoting.at).sort((a, b) => b.at - a.at)[0];
          // First verb of the quoted title ("modificarea" in "modificarea și completarea").
          const quotedVerb = verbs.filter((v) => v.at > quoting.at && v.end <= span.start).sort((a, b) => a.at - b.at)[0] ?? verb;
          if (verb.kind === "AMENDS" && own && /aprob/iu.test(title.slice(own.at, own.end)) && APPROVED_ORDINANCE.test(title.slice(own.end, quotedVerb.at))) {
            // The law approving an ordinance that amends our act: part of the amendment.
            kind = "AMENDS";
            factor = 0.85;
          } else if (verb.kind === "IMPLEMENTS") {
            // Changes to an act made under ours (an ANAF procedure order).
            kind = "IMPLEMENTS";
            factor = 0.7;
          } else kind = "MENTIONS";
        } else {
          kind = verb.kind;
          // "modificarea Ordinului ANAF nr. X privind ... Codul fiscal": the change is to another act made under ours.
          if (kind !== "INTERPRETS" && OTHER_ACT.test(outsideOwnSpans(title, verb.end, span.start, spans, span.spec))) {
            kind = "IMPLEMENTS";
            factor = 0.7;
          }
        }
      }
    }
    const c: WatchClassification = {
      watchKey: span.spec.key,
      kind,
      confidence: round(span.confidence * FACTOR[kind] * factor),
      foundIn: "title",
      evidence: title.slice(0, 500),
    };
    const prev = out.get(span.spec.key);
    // One row per watched act: the strongest relation wins, then the higher confidence.
    if (!prev || rank(c.kind) > rank(prev.kind) || (rank(c.kind) === rank(prev.kind) && c.confidence > prev.confidence)) out.set(span.spec.key, c);
  }
  return out;
}

function rank(kind: WatchMatchKind): number {
  return { MENTIONS: 0, IMPLEMENTS: 1, INTERPRETS: 2, CORRECTS: 3, AMENDS: 4, REPEALS: 4, REPUBLISHES: 5 }[kind];
}

/*
 * The amending formula has a fixed shape:
 *   [Articolul I] [articolul 25 din] Legea nr. 227/2015 privind Codul fiscal, publicată în Monitorul
 *   Oficial al României, Partea I, nr. 688 din 10 septembrie 2015, cu modificările și completările
 *   ulterioare, se modifică și se completează după cum urmează:
 * The act must open a clause, and only these phrases may stand between it and the verb.
 */
const CLAUSE_START =
  /(?:^|[.:;]\s*|\n\s*|(?:Articolul|Art\.)\s*[IVXLC\d^]+\s*[.\-–]?\s*|^\s*\d+\.\s*)(?:(?:La\s+)?(?:articolul|art\.|alineatul|alin\.|punctul|pct\.|litera|lit\.|titlul|capitolul|anexa|anexele)\s+(?:nr\.\s*)?[\dIVXLC^]+(?:\s*\([\d^]+\))?\s*(?:,\s*|\s+))*(?:din\s+|la\s+)?$/u;
const MONTH_DATE = String.raw`\d{1,2}\s+\p{L}+\s+\d{4}`;
const FORMULA_FILLERS: RegExp[] = [
  new RegExp(String.raw`(?:re)?publicat[ăae]?\s+în\s+Monitorul\s+Oficial(?:\s+al\s+Rom[âa]niei)?(?:\s*,\s*Partea\s+I)?\s*,?\s*nr\.\s*[\d.]+(?:\s*bis)?\s+din\s+${MONTH_DATE}`, "giu"),
  /cu\s+modific[ăa]ril[e]?(?:\s+(?:și|si)\s+complet[ăa]rile)?\s+ulterioare/giu,
  /aprobat[ăae]?\s+(?:cu\s+modific[ăa]ri(?:\s+(?:și|si)\s+complet[ăa]ri)?\s+)?prin\s+(?:Legea|Hot[ăa]r[âa]rea\s+Guvernului)\s+nr\.\s*[\d.]+\s*\/\s*\d{4}/giu,
  /republicat[ăae]?/giu,
  /privind/giu,
];

function onlyFormulaFillers(between: string): boolean {
  let rest = between;
  for (const re of FORMULA_FILLERS) rest = rest.replace(re, " ");
  return /^[\s,]*$/u.test(rest);
}

/** "Legea nr. 227/2015 ..., publicată în ..., se modifică ..." in the act's own text. */
function classifyText(text: string, spans: Span[]): Map<string, WatchClassification> {
  const out = new Map<string, WatchClassification>();
  for (const span of spans) {
    if (out.has(span.spec.key)) continue;
    // Only where a clause opens with the act; "prevăzută la art. 364 din Codul fiscal, autorizația ... se modifică" is not ours.
    if (!CLAUSE_START.test(text.slice(Math.max(0, span.start - 160), span.start))) continue;
    TEXT_AMENDMENT.lastIndex = span.end;
    const v = TEXT_AMENDMENT.exec(text);
    if (!v || v.index > span.end + 450) continue;
    if (!onlyFormulaFillers(outsideOwnSpans(text, span.end, v.index, spans, span.spec))) continue;
    const kind: WatchMatchKind = /abrog/iu.test(v[0]) ? "REPEALS" : "AMENDS";
    out.set(span.spec.key, {
      watchKey: span.spec.key,
      kind,
      confidence: round(span.confidence * 0.85),
      foundIn: "text",
      evidence: text.slice(span.start, v.index + v[0].length).replace(/\s+/g, " ").slice(0, 500),
    });
  }
  return out;
}

export function classifyForWatch(act: ClassifiableAct, specs: readonly WatchedActSpec[] = WATCHED_ACTS): WatchClassification[] {
  // Nothing before September 2015 can refer to these acts.
  if (act.actYear !== null && act.actYear < 2015) return [];
  const results = new Map<string, WatchClassification>();
  const self = specs.filter((s) => isWatchedRecord(s, act));
  const republication = act.republication ?? REPUBLISHED.test(act.title);
  for (const s of self) {
    if (republication) {
      results.set(s.key, { watchKey: s.key, kind: "REPUBLISHES", confidence: 0.95, foundIn: "title", evidence: act.title.slice(0, 500) });
    }
  }
  // A watched act's own records relate to the others by design (the norms implement the code): not news.
  if (self.length) return [...results.values()];
  const title = act.title.replace(/\s+/g, " ");
  const titleSpans = findMentions(title, specs);
  for (const [k, c] of classifyTitle(title, titleSpans, act.actType)) results.set(k, c);

  // Court decisions quote amending clauses of other acts; their text is not their own change.
  const quotes = act.actType === "DECIZIE" || act.actType === "DECIZIE_CCR";
  if (act.text && !quotes) {
    const textSpans = findMentions(act.text, specs);
    for (const [k, c] of classifyText(act.text, textSpans)) {
      const prev = results.get(k);
      // The text formula is stronger evidence of an amendment than a bare title mention.
      if (!prev || rank(c.kind) > rank(prev.kind)) results.set(k, c);
    }
  }
  return [...results.values()];
}

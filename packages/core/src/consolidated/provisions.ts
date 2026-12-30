import type { ActType } from "@lege/db";
import { foldForMatching } from "../text/normalize.js";
import { compareDates, parseRomanianDate, type CalendarDate } from "../text/romanian-dates.js";
import { normalizeActNumber } from "../text/title.js";
import { DIVISION_KINDS, namesUnit, nestLooseItems, type ChangeNote, type ConsolidatedPage, type Unit } from "./page.js";

export type ConsolidatedArticleKind = "ARTICLE" | "ANNEX" | "POINT";

/**
 * One article, annex or norms point of a consolidated form, with where it
 * sits in the code. The norms (HG 1/2016) have no articles: each title is a
 * run of numbered points ("1.", "2." …), numbered again in every title.
 */
export interface ConsolidatedArticleData {
  /** "331", "500^1", "anexa-1", "titlul-vii-pct-15". Unique in the form. */
  key: string;
  kind: ConsolidatedArticleKind;
  /** "Articolul 331", "Anexa nr. 1", "Punctul 15". */
  label: string;
  /** Marginal heading: "Măsuri de simplificare". */
  title: string;
  /** Enclosing divisions, outermost first: "Titlul VII Taxa pe valoarea adăugată". */
  divisions: string[];
  unit: Unit;
}

export type ChangeOp = "MODIFIED" | "INSERTED" | "REPEALED" | "OTHER";

export interface AmendingActRef {
  /** "ORDONANȚA DE URGENȚĂ nr. 52 din 11 decembrie 2026". */
  heading: string;
  actType: ActType;
  number: string;
  date: CalendarDate;
}

export interface NoteDetails {
  op: ChangeOp;
  /** The verb as written: "modificat", "abrogată". */
  verb: string;
  byAct: AmendingActRef | null;
  /** Monitorul Oficial issue that published the amending act. */
  publication: { number: string; date: CalendarDate } | null;
}

export interface ProvisionChange {
  articleKey: string;
  /** Stable path inside the article: "" (the article), "(2)", "(2)|a)|1.". */
  provisionKey: string;
  /** "art. 331 alin. (2) lit. a) pct. 1". */
  label: string;
  /** Order of the provision in the article. */
  position: number;
  note: ChangeNote;
  details: NoteDetails;
  /** Text of the provision now, labels included, one sub-unit per line. */
  newText: string;
}

const ACT_HEADING =
  /\b(LEGEA|LEGE|ORDONAN[ȚŢT][AĂ]\s+DE\s+URGEN[ȚŢT][ĂA]|ORDONAN[ȚŢT][AĂ]|HOT[ĂA]R[ÂA]REA|DECIZIA|DECRETUL|ORDINUL|RECTIFICAREA)\s+nr\.\s*([\d.]+)\s+din\s+(\d{1,2})\s+(\p{L}+)\s+(\d{4})/u;
const PUBLICATION = /MONITORUL\s+OFICIAL\s+nr\.\s*([\d.]+(?:\s*bis)?)\s+din\s+(\d{1,2})\s+(\p{L}+)\s+(\d{4})/iu;
const VERB = /\b(?:a|au)\s+fost\s+(\p{L}+)/u;

/** Notes name acts in the articled form: "LEGEA", "HOTĂRÂREA", "ORDINUL". */
function noteActType(word: string): ActType {
  const w = foldForMatching(word).replace(/\s+/g, " ");
  if (w.startsWith("ordonanta de urgenta")) return "ORDONANTA_URGENTA";
  if (w.startsWith("ordonanta")) return "ORDONANTA";
  if (w.startsWith("lege")) return "LEGE";
  // Acts amending the codes this way are Government decisions.
  if (w.startsWith("hotarar")) return "HOTARARE_GUVERN";
  if (w.startsWith("decizi")) return "DECIZIE";
  if (w.startsWith("decret")) return "DECRET";
  if (w.startsWith("ordin")) return "ORDIN";
  if (w.startsWith("rectificar")) return "RECTIFICARE";
  return "OTHER";
}

function opFor(verb: string): ChangeOp {
  const v = verb.toLowerCase();
  if (/^(modificat|înlocuit|inlocuit|rectificat)/.test(v)) return "MODIFIED";
  if (/^(completat|introdus)/.test(v)) return "INSERTED";
  if (/^(abrogat|eliminat)/.test(v)) return "REPEALED";
  return "OTHER";
}

/** Reads "… a fost modificat de Punctul 1, Articolul I din ORDONANȚA DE URGENȚĂ nr. 52 din …, publicată în MONITORUL OFICIAL nr. 1019 din …". */
export function parseNoteDetails(text: string): NoteDetails {
  const verbMatch = VERB.exec(text);
  const verb = verbMatch?.[1] ?? "";
  // The amending act is the first act named after the verb; older notes go on
  // to name the act it completes ("care completează art. I din OUG nr. 50 …").
  const after = verbMatch ? text.slice(verbMatch.index) : text;
  const act = ACT_HEADING.exec(after);
  let byAct: AmendingActRef | null = null;
  if (act) {
    const date = parseRomanianDate(act[3]!, act[4]!.toLowerCase(), act[5]!);
    if (date) {
      byAct = {
        heading: act[0],
        actType: noteActType(act[1]!),
        number: normalizeActNumber(act[2]!),
        date,
      };
    }
  }
  const pubText = act ? after.slice(act.index + act[0].length) : after;
  const pub = PUBLICATION.exec(pubText);
  const pubDate = pub ? parseRomanianDate(pub[2]!, pub[3]!.toLowerCase(), pub[4]!) : null;
  return {
    op: opFor(verb),
    verb,
    byAct,
    publication: pub && pubDate ? { number: normalizeActNumber(pub[1]!).replace(/bis$/i, " bis"), date: pubDate } : null,
  };
}

// Codul civil writes "Articolul 1.381" and sometimes "Articolul 1 074".
const ARTICLE_LABEL = /^Articolul\s+(\d{1,3}(?:[. ]\d{3})+|\d+)(?:\s*\^\s*(\d+))?\b/u;
const ANNEX_LABEL = /^Anexa(?:\s+nr\.\s*(\d+(?:\s*\^\s*\d+)?))?/iu;

function articleKey(label: string): string | null {
  const m = ARTICLE_LABEL.exec(label);
  if (!m) return null;
  const n = m[1]!.replace(/[. ]/g, "");
  return m[2] ? `${n}^${m[2]}` : n;
}

// The dot is sometimes missing in the source ("120" for "120.").
const POINT_LABEL = /^(\d+)(?:\s*\^\s*(\d+))?\.?$/u;
const TITLE_LABEL = /^Titlul\s+([IVXLC]+)(?:\s*\^\s*(\d+))?\b/iu;

/** "titlul-vii-pct-15" for point 15 under "Titlul VII …". */
function pointKey(label: string, divisions: string[]): string | null {
  const m = POINT_LABEL.exec(label.trim());
  if (!m) return null;
  const t = divisions.map((d) => TITLE_LABEL.exec(d)).find(Boolean);
  const title = t ? `titlul-${t[1]!.toLowerCase()}${t[2] ? `^${t[2]}` : ""}-` : "";
  return `${title}pct-${m[1]}${m[2] ? `^${m[2]}` : ""}`;
}

/** "Titlul VII pct. 15": how the norms are cited. */
function pointCitation(article: Pick<ConsolidatedArticleData, "label" | "divisions">): string {
  const t = article.divisions.map((d) => TITLE_LABEL.exec(d)).find(Boolean);
  const n = article.label.replace(/^Punctul\s+/u, "");
  return t ? `${t[0]} pct. ${n}` : `pct. ${n}`;
}

/** A norms point names the code provision it applies: "În aplicarea prevederilor art. 7 pct. 3 din … Codul fiscal". */
const APPLIES_TO = /\b(art\.\s*\d+(?:\s*\^\s*\d+)?(?:\s+(?:alin\.|lit\.|pct\.)\s*\S+?)*)\s+din\s+(?:Legea\s+nr\.\s*227\/2015|Codul\s+fiscal)/u;

function pointTitle(u: Unit): string {
  const first = [u.text, ...u.children.slice(0, 1).map((c) => c.text)].find((t) => t.trim());
  const m = first ? APPLIES_TO.exec(first.slice(0, 400)) : null;
  return m ? `Aplicarea ${m[1]!.replace(/\s+/g, " ")} din Codul fiscal` : "";
}

/**
 * Many norms points write their alineat (1) in the point's own body ("9. (1) În
 * categoria …") and the later alineats as units. Make (1) a unit too, with the
 * notes about it, so that "Alineatul (1) … a fost abrogat" is not read as the
 * whole point repealed.
 */
function splitFirstAlineat(u: Unit): void {
  const m = /^\((\d+(?:\^\d+)?)\)\s+/u.exec(u.text);
  if (!m || !u.children.some((c) => c.kind === "ALN")) return;
  const first: Unit = { kind: "ALN", label: `(${m[1]})`, name: "", text: u.text.slice(m[0].length), notes: [], editorial: [], children: [] };
  const about = (n: ChangeNote) => namesUnit(n.text, first) || /^Partea introductivă a (?:alineatului|Alineatul(?:ui)?) \(1\)/iu.test(n.text.trim());
  first.notes = u.notes.filter(about);
  u.notes = u.notes.filter((n) => !about(n));
  u.text = "";
  u.children = [first, ...u.children];
}

function groupsArticles(u: Unit): boolean {
  return u.children.some((c) => c.kind === "ART" || groupsArticles(c));
}

/** Articles, annexes and norms points in document order, with their divisions. */
export function consolidatedArticles(page: ConsolidatedPage): ConsolidatedArticleData[] {
  const out: ConsolidatedArticleData[] = [];
  const seen = new Map<string, number>();
  const unique = (key: string) => {
    const n = (seen.get(key) ?? 0) + 1;
    seen.set(key, n);
    return n > 1 ? `${key}#${n}` : key;
  };
  const points: ConsolidatedArticleData[] = [];
  const walk = (units: Unit[], divisions: string[]) => {
    // A point at division level owns what follows it up to the next point:
    // its alineats come as siblings ("1." with an empty body, then "(1)" …).
    let point: ConsolidatedArticleData | null = null;
    for (const u of units) {
      // Whatever its class, a unit with articles inside it groups articles: Codul
      // civil has levels below the section that are marked as points or paragraphs.
      if (u.kind !== "ART" && u.kind !== "ANX" && !DIVISION_KINDS.has(u.kind) && groupsArticles(u)) {
        point = null;
        const label = [u.label, u.name].filter(Boolean).join(" ");
        walk(u.children, label ? [...divisions, label] : divisions);
        continue;
      }
      if (u.kind === "PCT" && divisions.length) {
        const key = pointKey(u.label, divisions);
        if (key) {
          point = { key: unique(key), kind: "POINT", label: `Punctul ${u.label.trim().replace(/\.$/, "")}`, title: "", divisions, unit: { ...u, children: [...u.children] } };
          points.push(point);
          out.push(point);
          continue;
        }
      }
      if (point && !DIVISION_KINDS.has(u.kind) && u.kind !== "ART" && u.kind !== "ANX") {
        point.unit.children.push(u);
        continue;
      }
      point = null;
      if (DIVISION_KINDS.has(u.kind)) {
        walk(u.children, [...divisions, [u.label, u.name].filter(Boolean).join(" ")]);
      } else if (u.kind === "ART") {
        const key = articleKey(u.label);
        if (!key) continue;
        const first = u.children[0];
        const title = first && first.kind === "PAR" && !first.children.length && first.text.length < 200 ? first.text : u.name;
        out.push({ key: unique(key), kind: "ARTICLE", label: u.label, title, divisions, unit: u });
      } else if (u.kind === "ANX") {
        const m = ANNEX_LABEL.exec(u.label);
        const n = m?.[1]?.replace(/\s+/g, "") ?? "";
        // The norms number annexes again in every title: name a repeat by its title.
        let key = n ? `anexa-${n}` : "anexa";
        const t = seen.has(key) ? divisions.map((d) => TITLE_LABEL.exec(d)).find(Boolean) : null;
        if (t) key = `titlul-${t[1]!.toLowerCase()}${t[2] ? `^${t[2]}` : ""}-${key}`;
        out.push({ key: unique(key), kind: "ANNEX", label: u.label || "Anexă", title: u.name, divisions, unit: u });
      }
    }
  };
  walk(page.units, []);
  for (const p of points) {
    splitFirstAlineat(p.unit);
    p.unit.children = nestLooseItems(p.unit.children);
    p.title = pointTitle(p.unit);
  }
  return out;
}

const PATH_LABEL: Partial<Record<Unit["kind"], string>> = { ALN: "alin.", LIT: "lit.", PCT: "pct." };

interface ProvisionNode {
  unit: Unit;
  key: string;
  label: string;
  ancestors: ProvisionNode[];
}

/** Every unit of an article with a stable key. Units without a label are numbered among their siblings of the same kind. */
export function provisionNodes(article: ConsolidatedArticleData): ProvisionNode[] {
  const base =
    article.kind === "ARTICLE" ? `art. ${article.key.replace(/#\d+$/, "")}` : article.kind === "POINT" ? pointCitation(article) : article.label;
  const out: ProvisionNode[] = [];
  const visit = (u: Unit, path: string[], words: string[], ancestors: ProvisionNode[]) => {
    const node: ProvisionNode = { unit: u, key: path.join("|"), label: [base, ...words].join(" "), ancestors };
    out.push(node);
    const counts = new Map<string, number>();
    const used = new Map<string, number>();
    for (const c of u.children) {
      let segment: string;
      let word: string;
      if (c.label && c.kind !== "LIN") {
        segment = c.label;
        word = PATH_LABEL[c.kind] ? `${PATH_LABEL[c.kind]} ${c.label}` : c.label;
      } else {
        const n = (counts.get(c.kind) ?? 0) + 1;
        counts.set(c.kind, n);
        segment = `${c.kind.toLowerCase()}#${n}`;
        word = c.kind === "LIN" ? `liniuța ${n}` : c.kind === "BLC" ? `tabelul ${n}` : `paragraful ${n}`;
      }
      // The same label twice under one parent (lists restarting inside a paragraph): number the repeats.
      const seen = (used.get(segment) ?? 0) + 1;
      used.set(segment, seen);
      if (seen > 1) segment = `${segment}#${seen}`;
      visit(c, [...path, segment], [...words, word], [...ancestors, node]);
    }
  };
  visit(article.unit, [], [], []);
  return out;
}

/** The unit's text with its sub-units, one per line, labels included. Notes are left out. */
export function unitText(u: Unit, includeLabel = true): string {
  const head = [includeLabel ? u.label : "", u.kind === "ART" || u.kind === "ANX" ? u.name : "", u.text].filter(Boolean).join(" ");
  const lines = head ? [head] : [];
  for (const c of u.children) {
    const t = unitText(c);
    if (t) lines.push(t);
  }
  return lines.join("\n");
}

function latest(notes: ChangeNote[]): ChangeNote | null {
  let best: ChangeNote | null = null;
  for (const n of notes) if (!best || compareDates(n.date, best.date) >= 0) best = n;
  return best;
}

/**
 * The last change of every provision that has one. A provision whose ancestor
 * was changed later is covered by the ancestor's change and is not listed.
 */
export function latestChanges(article: ConsolidatedArticleData): ProvisionChange[] {
  const nodes = provisionNodes(article);
  const lastOf = new Map<ProvisionNode, ChangeNote | null>(nodes.map((n) => [n, latest(n.unit.notes)]));
  const out: ProvisionChange[] = [];
  nodes.forEach((n, position) => {
    const note = lastOf.get(n);
    if (!note) return;
    const coveredBy = n.ancestors.some((a) => {
      const an = lastOf.get(a);
      return an && compareDates(an.date, note.date) >= 0;
    });
    if (coveredBy) return;
    out.push({
      articleKey: article.key,
      provisionKey: n.key,
      label: n.label,
      position,
      note,
      details: parseNoteDetails(note.text),
      newText: unitText(n.unit),
    });
  });
  return out;
}

/** Finds a provision by key in another form of the same article. */
export function findProvision(article: ConsolidatedArticleData, provisionKey: string): Unit | null {
  return provisionNodes(article).find((n) => n.key === provisionKey)?.unit ?? null;
}

export interface KeyedUnit extends Omit<Unit, "children"> {
  /** Provision key, as in ProvisionChange.provisionKey. */
  key: string;
  children: KeyedUnit[];
}

/** The article's unit tree with every unit's provision key, for display. */
export function keyedUnitTree(article: Pick<ConsolidatedArticleData, "key" | "kind" | "label" | "unit">): KeyedUnit {
  const keys = new Map<Unit, string>();
  for (const n of provisionNodes({ ...article, title: "", divisions: [] })) keys.set(n.unit, n.key);
  const build = (u: Unit): KeyedUnit => ({ ...u, key: keys.get(u) ?? "", children: u.children.map(build) });
  return build(article.unit);
}

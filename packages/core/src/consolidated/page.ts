import type { ChildNode, Element } from "domhandler";
import { parseDocument } from "htmlparser2";
import { normalizeInline } from "../text/normalize.js";
import { isValidCalendarDate, type CalendarDate } from "../text/romanian-dates.js";

/**
 * A "Forma consolidată" page from legislatie.just.ro (/Public/DetaliiDocument/<id>).
 * The portal marks every structural unit with a class: S_TTL (titlu), S_CAP,
 * S_SEC, S_ART, S_ALN (alineat), S_LIT (literă), S_PCT (punct), S_LIN
 * (liniuță), S_ANX (anexă), S_NTA (editorial note), S_PAR (paragraph). Each
 * unit has *_TTL (its label), *_DEN (its name) and *_BDY (its content).
 * Change notes are S_PAR paragraphs reading "(la 11-12-2026, ... a fost
 * modificat de ...)" inside the unit they describe.
 *
 * Consolidated forms are not official (DATA_SOURCES.md §4): the text in force
 * is the one in Monitorul Oficial. Everything built from this page says so.
 */

export type UnitKind = "TTL" | "CAP" | "SEC" | "ART" | "ALN" | "LIT" | "PCT" | "LIN" | "ANX" | "BLC" | "CRT" | "PRT" | "SSEC" | "PAR";

const UNIT_KINDS = new Set<string>(["TTL", "CAP", "SEC", "ART", "ALN", "LIT", "PCT", "LIN", "ANX", "BLC", "CRT", "PRT", "SSEC"]);
/** Units that group articles; everything below an article is a provision. */
export const DIVISION_KINDS = new Set<UnitKind>(["CRT", "PRT", "TTL", "CAP", "SEC", "SSEC"]);

export interface ChangeNote {
  /** "la DD-MM-YYYY": the date the consolidation applies the change from. */
  date: CalendarDate;
  /** Note text without the surrounding parentheses, whitespace collapsed. */
  text: string;
}

export interface Unit {
  kind: UnitKind;
  /** "Articolul 331", "(6)", "a)", "1.", "–". Empty for unlabelled paragraphs. */
  label: string;
  /** The unit's name: "Dispoziții generale" for a title, rarely set below articles. */
  name: string;
  /** Text that belongs to this unit itself, without its sub-units and notes. */
  text: string;
  notes: ChangeNote[];
  /** Editorial "Notă" boxes, verbatim. Not part of the legal text. */
  editorial: string[];
  children: Unit[];
}

export interface ConsolidationEntry {
  /** Portal document id of that consolidation; null for the one on this page. */
  documentId: string | null;
  date: CalendarDate;
}

export interface ConsolidatedPage {
  /** Portal id of the consolidation shown (hidden input "id_act"). */
  documentId: string | null;
  /** "CODUL FISCAL din 8 septembrie 2015". */
  title: string;
  /** "(Legea nr. 227/2015)". */
  subtitle: string;
  issuer: string;
  publication: string;
  /** Date of the consolidation shown; the first entry of the history list. */
  asOf: CalendarDate | null;
  /** Every consolidation, newest first, as the page lists them. */
  history: ConsolidationEntry[];
  /** Preamble paragraphs, divisions, articles and annexes, in document order. */
  units: Unit[];
}

export class ConsolidatedPageError extends Error {}

function classOf(el: Element): string {
  return el.attribs["class"] ?? "";
}

function isElement(n: ChildNode): n is Element {
  return n.type === "tag" || n.type === "script" || n.type === "style";
}

function decodeText(n: ChildNode): string {
  if (n.type === "text") return n.data;
  if (!isElement(n)) return "";
  if (n.name === "script" || n.name === "style") return "";
  if (n.name === "br") return " ";
  const cls = classOf(n);
  // Hidden "..." placeholders the page uses to collapse units.
  if (/_SHORT$|^TAG_COLLAPSED$/.test(cls)) return "";
  if (n.name === "table") return tableText(n);
  return n.children.map(decodeText).join("");
}

function tableText(table: Element): string {
  const rows: string[] = [];
  const walk = (el: Element) => {
    for (const c of el.children) {
      if (!isElement(c)) continue;
      if (c.name === "tr") {
        const cells = c.children.filter(isElement).filter((td) => td.name === "td" || td.name === "th");
        const row = cells.map((td) => normalizeInline(td.children.map(decodeText).join(""))).filter(Boolean).join(" | ");
        if (row) rows.push(row);
      } else walk(c);
    }
  };
  walk(table);
  return rows.length ? `\n${rows.join("\n")}\n` : "";
}

/** "(la 11-12-2026, ... )" */
const NOTE = /^\(\s*la\s+(\d{2})-(\d{2})-(\d{4})\s*,\s*([\s\S]*?)\s*\)\s*$/u;

export function parseChangeNote(raw: string): ChangeNote | null {
  const flat = normalizeInline(raw);
  const m = NOTE.exec(flat);
  if (!m) return null;
  const date = { year: Number(m[3]), month: Number(m[2]), day: Number(m[1]) };
  if (!isValidCalendarDate(date)) return null;
  return { date, text: normalizeInline(m[4]!) };
}

function childByClass(el: Element, cls: string): Element | undefined {
  return el.children.filter(isElement).find((c) => classOf(c) === cls);
}

function unitKind(cls: string): UnitKind | null {
  const m = /^S_([A-Z]+)$/.exec(cls);
  return m && UNIT_KINDS.has(m[1]!) ? (m[1] as UnitKind) : null;
}

function holdsArticle(el: Element): boolean {
  return el.children.some((c) => isElement(c) && (classOf(c) === "S_ART" || holdsArticle(c)));
}

function emptyUnit(kind: UnitKind, label: string, name: string): Unit {
  return { kind, label, name, text: "", notes: [], editorial: [], children: [] };
}

const SUBJECT_WORDS: Array<[RegExp, UnitKind]> = [
  [/^(?:Alineatul|Alin\.)\s*/u, "ALN"],
  [/^(?:Litera|Lit\.)\s*/u, "LIT"],
  [/^(?:Punctul|Pct\.)\s*/u, "PCT"],
  [/^Liniuța\s*/u, "LIN"],
];

/** The unit a note is about, by its first words: "Alineatul (4) din …", "Alin. (9) al art. 97 …" -> ALN "(4)". */
export function noteSubject(noteText: string): { kind: UnitKind; label: string } | null {
  const t = noteText.trim();
  for (const [re, kind] of SUBJECT_WORDS) {
    const m = re.exec(t);
    if (!m) continue;
    const label = /^\S+/u.exec(t.slice(m[0].length))?.[0].replace(/[,.]$/, "");
    return label ? { kind, label } : null;
  }
  return null;
}

/** True when the note's subject is this unit. */
export function namesUnit(noteText: string, u: Unit): boolean {
  const s = noteSubject(noteText);
  return !!s && !!u.label && s.kind === u.kind && s.label === u.label.trim().replace(/\.$/, "");
}

/**
 * The preceding sibling a note is about: the nearest earlier unit of the kind
 * the note names, if its label matches ("Alineatul (39) din Punctul 8." after
 * "(39)" and the letters that older pages leave next to it).
 */
function namedSibling(noteText: string, siblings: Unit[]): Unit | null {
  const s = noteSubject(noteText);
  if (!s) return null;
  for (let i = siblings.length - 1; i >= 0; i--) {
    const u = siblings[i]!;
    if (u.kind !== s.kind) continue;
    return namesUnit(noteText, u) ? u : null;
  }
  return null;
}

/** "Articolul 120" in a note about article 120; "Anexa nr. 1" about annex 1. */
function namesWhole(noteText: string, u: Unit): boolean {
  const t = noteText.trim().replace(/\s+/g, " ");
  if (u.kind === "ART") {
    const m = /^(?:Articolul|Denumirea marginală a articolului|Titlul articolului) (\S+?)[,.]?(?: |$)/iu.exec(t);
    return !!m && u.label.replace(/\s+/g, " ").replace(/^Articolul /u, "").replace(/\s*\^\s*/g, "^") === m[1];
  }
  if (u.kind === "ANX") return !!u.label && (t + " ").startsWith(u.label.replace(/\s+/g, " ").replace(/[,.]$/, "") + " ") || t.startsWith(`${u.label.replace(/\s+/g, " ")},`);
  return false;
}

/** Reads the content of a unit body (or of the document root) into `into`. */
function readBody(nodes: ChildNode[], into: Unit): void {
  const own: string[] = [];
  const flushText = () => {
    const t = normalizeInline(own.join(""));
    if (t) into.text = into.text ? `${into.text}\n${t}` : t;
    own.length = 0;
  };
  for (const n of nodes) {
    if (!isElement(n)) {
      own.push(decodeText(n));
      continue;
    }
    const cls = classOf(n);
    const kind = unitKind(cls);
    if (kind) {
      flushText();
      into.children.push(readUnit(n, kind));
      continue;
    }
    if (cls === "S_PAR") {
      const raw = decodeText(n);
      const note = parseChangeNote(raw);
      if (note) {
        // A note can follow the unit it is about instead of sitting inside it
        // ("(4) Abrogat." then "Alineatul (4) din Punctul 9. … a fost abrogat").
        const named = own.join("").trim() ? null : namedSibling(note.text, into.children);
        (named ?? into).notes.push(note);
        continue;
      }
      // A paragraph can hold nested paragraphs and units; keep them in order.
      flushText();
      const nested = holdsArticle(n) || n.children.some((c) => isElement(c) && (unitKind(classOf(c)) || classOf(c) === "S_PAR"));
      if (nested) {
        const par = emptyUnit("PAR", "", "");
        readBody(n.children, par);
        if (!par.children.length && !par.notes.length && !par.editorial.length) {
          if (par.text) into.children.push(par);
        } else into.children.push(par);
      } else {
        const text = normalizeInline(raw);
        if (text) into.children.push({ ...emptyUnit("PAR", "", ""), text });
      }
      continue;
    }
    if (cls === "S_NTA") {
      const body = n.children.filter(isElement).find((c) => (c.attribs["id"] ?? "").endsWith("_lung")) ?? n;
      const text = normalizeInline(body.children.map(decodeText).join(""));
      if (text) into.editorial.push(text);
      continue;
    }
    if (cls === "S_SMN") {
      // Signatures: kept as text, they are part of the published act.
      flushText();
      const text = normalizeInline(decodeText(n));
      if (text) into.children.push({ ...emptyUnit("PAR", "", ""), text });
      continue;
    }
    if (cls === "S_DEN" || cls === "S_HDR" || cls === "S_EMT" || cls === "S_PUB" || n.attribs["id"] === "fisaact") continue;
    if (holdsArticle(n)) {
      // A division this reader does not know by name (Codul civil has more levels than
      // Codul fiscal): its articles must be read as articles, never as running text.
      flushText();
      const base = classOf(n);
      const title = childByClass(n, `${base}_TTL`);
      const name = childByClass(n, `${base}_DEN`);
      if (!title) {
        readBody(n.children, into);
        continue;
      }
      const division = emptyUnit("SSEC", normalizeInline(decodeText(title)), name ? normalizeInline(decodeText(name)) : "");
      readBody((childByClass(n, `${base}_BDY`) ?? n).children, division);
      into.children.push(division);
      continue;
    }
    own.push(decodeText(n));
  }
  flushText();
}

function readUnit(el: Element, kind: UnitKind): Unit {
  const base = `S_${kind}`;
  const label = normalizeInline(childByClass(el, `${base}_TTL`) ? decodeText(childByClass(el, `${base}_TTL`)!) : "");
  const den = childByClass(el, `${base}_DEN`);
  const unit = emptyUnit(kind, label, den ? normalizeInline(decodeText(den)) : "");
  const body = childByClass(el, `${base}_BDY`);
  if (body) readBody(body.children, unit);
  // Change notes and editorial notes can also sit next to the body.
  for (const c of el.children) {
    if (!isElement(c) || c === body) continue;
    const cls = classOf(c);
    // Articles beside the body, or in a unit without one, belong to the unit too.
    if (kind !== "ART" && (cls === "S_ART" || holdsArticle(c))) {
      readBody([c], unit);
      continue;
    }
    if (cls === "S_PAR") {
      const note = parseChangeNote(decodeText(c));
      if (note) unit.notes.push(note);
    } else if (cls === "S_NTA") {
      const text = normalizeInline(decodeText(c));
      if (text) unit.editorial.push(text);
    }
  }
  // A wholly repealed article reads "Abrogat." in a paragraph that also holds
  // the note "Articolul 120 … a fost abrogat": the note is about the article.
  if (kind === "ART" || kind === "ANX") {
    for (const c of unit.children) {
      if (c.kind !== "PAR" || c.label) continue;
      const whole = c.notes.filter((n) => namesWhole(n.text, unit));
      if (!whole.length) continue;
      unit.notes.push(...whole);
      c.notes = c.notes.filter((n) => !whole.includes(n));
    }
  }
  if (kind === "ART") unit.children = nestLooseItems(unit.children);
  return unit;
}

/**
 * Older consolidations close an alineat before its letters, so "a)", "b)"
 * end up as the alineat's siblings rather than its children; the latest
 * page nests them. A letter or point that follows an alineat directly
 * belongs to it, so move it there: provision keys then read "(1)|m)" in
 * every consolidation and an old text can be found by the new key.
 */
export function nestLooseItems(children: Unit[]): Unit[] {
  const out: Unit[] = [];
  let alineat: Unit | null = null;
  for (const c of children) {
    if (c.kind === "ALN") alineat = c;
    else if (alineat && (c.kind === "LIT" || c.kind === "PCT")) {
      alineat.children.push(c);
      continue;
    } else alineat = null;
    out.push(c);
  }
  return out;
}

function findById(nodes: ChildNode[], id: string): Element | null {
  for (const n of nodes) {
    if (!isElement(n)) continue;
    if (n.attribs["id"] === id) return n;
    const hit = findById(n.children, id);
    if (hit) return hit;
  }
  return null;
}

function findAllByClass(nodes: ChildNode[], cls: string, out: Element[] = []): Element[] {
  for (const n of nodes) {
    if (!isElement(n)) continue;
    if (classOf(n) === cls) out.push(n);
    else findAllByClass(n.children, cls, out);
  }
  return out;
}

const DDMMYYYY = /^(\d{2})\.(\d{2})\.(\d{4})$/;

function readHistory(root: ChildNode[]): ConsolidationEntry[] {
  const box = findById(root, "istoric_fa");
  if (!box) return [];
  const out: ConsolidationEntry[] = [];
  const anchors: Element[] = [];
  const collect = (nodes: ChildNode[]) => {
    for (const n of nodes) {
      if (!isElement(n)) continue;
      if (n.name === "a") anchors.push(n);
      else collect(n.children);
    }
  };
  collect(box.children);
  for (const a of anchors) {
    const m = DDMMYYYY.exec(normalizeInline(decodeText(a)));
    if (!m) continue;
    const date = { year: Number(m[3]), month: Number(m[2]), day: Number(m[1]) };
    if (!isValidCalendarDate(date)) continue;
    const href = a.attribs["href"] ?? "";
    const id = /DetaliiDocument\/(\d+)/.exec(href)?.[1] ?? null;
    out.push({ documentId: id, date });
  }
  return out;
}

export function parseConsolidatedPage(html: string): ConsolidatedPage {
  const doc = parseDocument(html, { decodeEntities: true, recognizeSelfClosing: true });
  const container = findById(doc.children, "div_Formaconsolidata");
  if (!container) throw new ConsolidatedPageError("no consolidated form on the page (div_Formaconsolidata missing)");
  const text = (cls: string) => {
    const el = findAllByClass(container.children, cls)[0];
    return el ? normalizeInline(decodeText(el)) : "";
  };
  const root = emptyUnit("PAR", "", "");
  readBody(container.children, root);
  const units = root.children;
  if (!units.some((u) => u.kind === "ART" || DIVISION_KINDS.has(u.kind))) {
    throw new ConsolidatedPageError("the consolidated form has no articles");
  }
  const history = readHistory(doc.children);
  const idInput = findById(doc.children, "id_act");
  const publication = findAllByClass(container.children, "S_PUB_BDY")[0];
  return {
    documentId: idInput?.attribs["value"] ?? null,
    title: text("S_DEN"),
    subtitle: text("S_HDR"),
    issuer: text("S_EMT_BDY"),
    publication: publication ? normalizeInline(decodeText(publication)) : "",
    asOf: history.find((h) => h.documentId === null)?.date ?? history[0]?.date ?? null,
    history,
    units,
  };
}

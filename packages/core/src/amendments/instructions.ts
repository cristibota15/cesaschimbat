/**
 * Reads the instructions of an amending act ("La articolul 331, alineatul (6)
 * se modifică și va avea următorul cuprins: …") as stored in our normalized
 * text, and finds the provision they name in another text. Pure functions;
 * no database. Everything here is a reading of the text, not a legal
 * statement: callers show it as such.
 *
 * Forms handled (survey of 41 amending acts, 2016–2026, DATA_SOURCES.md):
 * - a section: "Articolul I Legea nr. 227/2015 …, se modifică și se completează
 *   după cum urmează: 1. … 2. …", up to the next "Articolul <roman>" heading;
 * - a section on one article: "Articolul II Articolul 342 din Legea nr. 227/2015
 *   … se completează după cum urmează: 1. La alineatul (1), …";
 * - one instruction in one sentence: "Articolul XI La articolul 435 din Legea
 *   nr. 227/2015 …, alineatul (3^15) se modifică și va avea următorul cuprins: …".
 */

export type InstructionOp = "MODIFY" | "INSERT" | "REPEAL";

/** A place in an act. Empty lists mean "the whole level above". */
export interface ProvisionPath {
  article: string | null;
  paragraphs: string[];
  letters: string[];
  points: string[];
  /** "partea introductivă": the text before the first letter or point. */
  intro: boolean;
}

export interface AmendmentInstruction {
  /** "1", "2", … within the section; null for a one-sentence instruction. */
  point: string | null;
  op: InstructionOp;
  /** The instruction itself, up to "următorul cuprins:" or "se abrogă". */
  instruction: string;
  /** The provision changed, or for INSERT the provision added. */
  target: ProvisionPath;
  /** The new text, without the trailing "…" markers; null for REPEAL. */
  newText: string | null;
}

export interface AmendmentSection {
  /** "Articolul I". */
  heading: string;
  /** The sentence naming the amended act. */
  header: string;
  instructions: AmendmentInstruction[];
}

const ROMAN_HEADING = /(?:^|\s)(Articolul\s+[IVXLC]+|Articol\s+unic|ARTICOL\s+UNIC)\s/gu;
const SECTION_INTRO = /^([\s\S]{0,900}?)\s(?:se\s+modific[ăa](?:\s+și\s+se\s+complete[az]+[ăa])?|se\s+complete[az]+[ăa])\s+după\s+cum\s+urmeaz[ăa]\s*:\s*/u;
const POINT_START = /(?:^|\s)(\d{1,3})\.\s+(?=(?:La|După|Înainte|Articolul|Alineatul|Litera|Punctul|Titlul|Capitolul|Secțiunea|Anexa|Partea|În)(?!\p{L}))/gu;
const VERB = /\s(?:se\s+modific[ăa]|se\s+complete|va\s+avea|vor\s+avea|se\s+introduc|se\s+abrog[ăa])/u;
const CONTENT = /următorul\s+cuprins\s*:\s*/u;
const REPEAL = /se\s+abrog[ăa]/u;
const INSERT = /se\s+introduc/u;
/** Where an act's own text stops: signatures, approval formula. */
const ACT_END = /\s(?:Această\s+(?:lege|ordonanță|hotărâre)\s+a\s+fost|PRIM-MINISTRU|p\.\s*PRIM-MINISTRU|PREȘEDINTELE\s+CAMEREI|Contrasemnează|București,\s+\d)/u;

const LABEL = String.raw`\d+(?:\^\d+)?`;
const LETTER = String.raw`[a-z](?:\^\d+)?`;

/** Splits a text at its roman-numbered article headings. */
function romanSegments(text: string): Array<{ heading: string; body: string }> {
  const marks = [...text.matchAll(ROMAN_HEADING)].map((m) => ({ heading: m[1]!.replace(/\s+/gu, " "), start: (m.index ?? 0) + m[0].indexOf(m[1]!), bodyStart: (m.index ?? 0) + m[0].length }));
  return marks.map((m, i) => {
    let body = text.slice(m.bodyStart, marks[i + 1]?.start ?? text.length);
    const end = body.search(ACT_END);
    if (end >= 0) body = body.slice(0, end);
    return { heading: m.heading, body: body.trim() };
  });
}

/** Expands "(2)-(4)" and "a)-c)" between plain labels; labels with "^" are kept as written. */
function expand(from: string, to: string): string[] {
  if (/^\d+$/u.test(from) && /^\d+$/u.test(to) && Number(to) > Number(from) && Number(to) - Number(from) < 30) {
    return Array.from({ length: Number(to) - Number(from) + 1 }, (_, i) => String(Number(from) + i));
  }
  if (/^[a-z]$/u.test(from) && /^[a-z]$/u.test(to) && to > from) {
    return Array.from({ length: to.charCodeAt(0) - from.charCodeAt(0) + 1 }, (_, i) => String.fromCharCode(from.charCodeAt(0) + i));
  }
  return [from, to];
}

/**
 * The labels after a lead word: "alineatul (6)", "alineatele (2) și (3)",
 * "alin. (2)-(4)", "litere l^1) și l^2)", "punctele 3 și 4".
 */
function labels(words: string, lead: string, open: string, close: string, label: string): string[] {
  const item = `${open}${label}${close}`;
  const run = new RegExp(`(?:${lead})\\s*(${item}(?:\\s*(?:,|și|-|–)\\s*${item})*)`, "u").exec(words);
  if (!run) return [];
  const tokens = [...run[1]!.matchAll(new RegExp(`${open}(${label})${close}(\\s*[-–]\\s*)?`, "gu"))];
  const out: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!;
    const next = tokens[i + 1];
    if (t[2] && next) {
      out.push(...expand(t[1]!, next[1]!));
      i++;
    } else out.push(t[1]!);
  }
  return [...new Set(out)];
}

/** The provision named in an instruction's own words (before the verb or after "se introduce"). */
export function parseProvision(words: string, context: ProvisionPath | null = null): ProvisionPath {
  const article = new RegExp(`(?:articolul|art\\.)\\s+(${LABEL})(?!\\s*\\))`, "iu").exec(words)?.[1] ?? context?.article ?? null;
  const paragraphs = labels(words, String.raw`alineat(?:ul|ele|ului|e)|alin\.`, String.raw`\(`, String.raw`\)`, LABEL);
  const letters = labels(words, String.raw`liter(?:a|ele|ei|e)|lit\.`, "", String.raw`\)`, LETTER);
  const points = labels(words, String.raw`punct(?:ul|ele|ului|e)|pct\.`, "", String.raw`(?![\d^])`, LABEL);
  return {
    article,
    paragraphs: paragraphs.length ? paragraphs : (context?.paragraphs ?? []),
    letters,
    points,
    intro: /partea\s+introductiv[ăa]/u.test(words),
  };
}

/** "art. 331 alin. (6) lit. a)". */
export function provisionLabel(p: ProvisionPath): string {
  const parts: string[] = [];
  if (p.article) parts.push(`art. ${p.article}`);
  if (p.paragraphs.length) parts.push(`alin. ${p.paragraphs.map((x) => `(${x})`).join(", ")}`);
  if (p.letters.length) parts.push(`lit. ${p.letters.map((x) => `${x})`).join(", ")}`);
  if (p.points.length) parts.push(`pct. ${p.points.join(", ")}`);
  if (p.intro) parts.push("partea introductivă");
  return parts.join(" ") || "act";
}

function cleanNewText(text: string): string {
  return text
    .replace(/(?:\s*\.\.\.)+\s*$/u, "")
    .replace(/^\s*[„"]/u, "")
    .replace(/[“"]\s*$/u, "")
    .trim();
}

/** One instruction: a numbered point or the body of a one-sentence article. */
export function parseInstruction(raw: string, point: string | null, context: ProvisionPath | null): AmendmentInstruction | null {
  const text = raw.trim();
  const content = CONTENT.exec(text);
  const head = content ? text.slice(0, content.index) : text;
  const verb = VERB.exec(` ${head}`);
  if (!verb) return null;
  const before = ` ${head}`.slice(0, verb.index);
  const after = ` ${head}`.slice(verb.index);
  const op: InstructionOp = REPEAL.test(after) && !content ? "REPEAL" : INSERT.test(after) ? "INSERT" : "MODIFY";
  let target: ProvisionPath;
  if (op === "INSERT") {
    // "După articolul 25 se introduce un nou articol, articolul 25^1": the new provision is named after the verb.
    const anchor = parseProvision(before, context);
    const added = parseProvision(after.replace(/^[\s\S]*?se\s+introduc\S*/u, ""), null);
    target = {
      article: added.article ?? anchor.article,
      paragraphs: added.article ? added.paragraphs : added.paragraphs.length ? added.paragraphs : added.letters.length || added.points.length ? anchor.paragraphs : [],
      letters: added.letters,
      points: added.points,
      intro: false,
    };
  } else {
    target = parseProvision(before, context);
  }
  const instruction = content ? text.slice(0, content.index + content[0].length).trim() : (text.match(/^[\s\S]*?se\s+abrog[ăa]\.?/u)?.[0] ?? text).trim();
  return { point, op, instruction, target, newText: op === "REPEAL" || !content ? null : cleanNewText(text.slice(content.index + content[0].length)) };
}

function splitPoints(body: string): Array<{ n: string; text: string }> {
  const starts: Array<{ n: string; at: number; textAt: number }> = [];
  let expected = 1;
  for (const m of body.matchAll(POINT_START)) {
    // Points are numbered 1, 2, 3…: a list inside a new text cannot restart the count.
    if (Number(m[1]) !== expected) continue;
    starts.push({ n: m[1]!, at: m.index ?? 0, textAt: (m.index ?? 0) + m[0].length });
    expected++;
  }
  return starts.map((s, i) => ({ n: s.n, text: body.slice(s.textAt, starts[i + 1]?.at ?? body.length) }));
}

/**
 * The parts of an amending act that change the act `isTarget` recognises in
 * a section's opening sentence. Sections about other acts are skipped.
 */
export function findAmendmentSections(text: string, isTarget: (header: string) => boolean): AmendmentSection[] {
  const sections: AmendmentSection[] = [];
  for (const seg of romanSegments(text)) {
    const intro = SECTION_INTRO.exec(seg.body);
    if (intro && !/^La\s/u.test(seg.body)) {
      const header = intro[1]!.trim();
      if (!isTarget(header)) continue;
      // "Articolul 342 din Legea …": every point is inside that article.
      const own = new RegExp(`^Articolul\\s+(${LABEL})\\s+din\\s`, "u").exec(header);
      const context: ProvisionPath | null = own ? { article: own[1]!, paragraphs: [], letters: [], points: [], intro: false } : null;
      const rest = seg.body.slice(intro[0].length);
      const points = splitPoints(rest);
      // A single change may come unnumbered, after a dash: "– După alineatul (1^9) se introduc …".
      const instructions = (points.length ? points.map((p) => parseInstruction(p.text, p.n, context)) : [parseInstruction(rest.replace(/^[-–]\s*/u, ""), null, context)]).filter(
        (i): i is AmendmentInstruction => i !== null,
      );
      if (instructions.length) sections.push({ heading: seg.heading, header, instructions });
      continue;
    }
    // One instruction in one sentence: the act is cited before the verb.
    const verb = VERB.exec(` ${seg.body}`);
    if (!/^(?:La|După)\s/u.test(seg.body) || !verb) continue;
    const header = seg.body.slice(0, Math.max(0, verb.index - 1));
    if (!isTarget(header)) continue;
    const one = parseInstruction(seg.body, null, null);
    if (one) sections.push({ heading: seg.heading, header, instructions: [one] });
  }
  return sections;
}

// ---------------------------------------------------------------------------
// Finding a provision in a text
// ---------------------------------------------------------------------------

function order(label: string): [number, number] {
  const [base, sup] = label.split("^");
  const n = /^\d+$/u.test(base!) ? Number(base) : base!.charCodeAt(0);
  return [n, sup ? Number(sup) : 0];
}

function after(a: string, b: string): boolean {
  const [x, xs] = order(a);
  const [y, ys] = order(b);
  return x > y || (x === y && xs > ys);
}

/**
 * Starts of the items of one level in a text, in reading order, skipping
 * references ("alin. (4)", "lit. a)") and keeping only labels that grow, as
 * real item labels do.
 */
function itemStarts(text: string, kind: "paragraph" | "letter" | "point"): Array<{ label: string; at: number; textAt: number }> {
  const re =
    kind === "paragraph"
      ? new RegExp(`(^|\\s)\\((${LABEL})\\)\\s`, "gu")
      : kind === "letter"
        ? new RegExp(`(^|\\s)(${LETTER})\\)\\s`, "gu")
        : new RegExp(`(^|\\s)(${LABEL})\\.\\s`, "gu");
  const reference = /(?:alin\.|alineatul|alineatele|alineatului|lit\.|litera|literele|literei|pct\.|punctul|punctele|art\.|articolul|nr\.|și|sau|,|-|–)\s*$/iu;
  const out: Array<{ label: string; at: number; textAt: number }> = [];
  for (const m of text.matchAll(re)) {
    const at = (m.index ?? 0) + m[1]!.length;
    if (reference.test(text.slice(Math.max(0, at - 14), at))) continue;
    const label = m[2]!;
    const last = out.at(-1);
    if (last && !after(label, last.label)) continue;
    out.push({ label, at, textAt: at + m[0].length - m[1]!.length });
  }
  return out;
}

function slice(text: string, kind: "paragraph" | "letter" | "point", label: string): string | null {
  const starts = itemStarts(text, kind);
  const i = starts.findIndex((s) => s.label === label);
  if (i < 0) return null;
  return text.slice(starts[i]!.at, starts[i + 1]?.at ?? text.length).trim();
}

/**
 * The text of `path` inside `text`, which holds the provision `base` (an
 * article, or a paragraph of it, as an earlier amendment wrote it). Returns
 * null when it cannot be found; the caller then says so instead of guessing.
 */
export function extractProvision(text: string, path: ProvisionPath, base: ProvisionPath = { article: path.article, paragraphs: [], letters: [], points: [], intro: false }): string | null {
  let parts: string[] = [text.trim()];
  const levels: Array<["paragraph" | "letter" | "point", string[], string[]]> = [
    ["paragraph", path.paragraphs, base.paragraphs],
    ["letter", path.letters, base.letters],
    ["point", path.points, base.points],
  ];
  for (const [kind, wanted, have] of levels) {
    if (!wanted.length) continue;
    if (have.length) {
      // The base text is already this level: it must be the same item.
      if (wanted.join() !== have.join()) return null;
      continue;
    }
    if (parts.length !== 1) return null;
    const found = wanted.map((w) => slice(parts[0]!, kind, w));
    if (found.some((f) => f === null)) return null;
    parts = found as string[];
  }
  if (path.intro) {
    parts = parts.map((p) => {
      const first = [...itemStarts(p, "letter"), ...itemStarts(p, "point")].sort((a, b) => a.at - b.at)[0];
      return first && first.at > 0 ? p.slice(0, first.at).trim() : p;
    });
  }
  const out = parts.join(" ... ").trim();
  return out || null;
}

/** True when `outer` is `inner` or contains it. */
export function containsProvision(outer: ProvisionPath, inner: ProvisionPath): boolean {
  if (!outer.article || outer.article !== inner.article) return false;
  const level = (a: string[], b: string[]) => !a.length || (a.length <= b.length && a.every((x) => b.includes(x)));
  if (!level(outer.paragraphs, inner.paragraphs)) return false;
  if (outer.paragraphs.length && !level(outer.letters, inner.letters)) return false;
  if (outer.letters.length && !level(outer.points, inner.points)) return false;
  if (outer.intro && !inner.intro) return false;
  return true;
}

/** Text prepared for display and comparison: "..." markers become line breaks, the leading label goes. */
export function displayText(text: string): string {
  return text
    .replace(/\s*\.\.\.\s*/gu, "\n")
    .replace(/[ \t]+/gu, " ")
    .replace(/\n{2,}/gu, "\n")
    .trim();
}

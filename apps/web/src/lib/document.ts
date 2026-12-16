// Turns the API's document blocks into a reading layout: division headings with
// levels, articles with their marginal titles and numbered paragraphs, and pages
// for very long acts. Nothing here changes wording: every character shown comes
// from the API text; only line breaks and grouping are added.

import type { DocumentBlock, Paragraph } from "./types";

export type DivisionLevel = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export interface DivisionView {
  type: "division";
  index: number;
  id: string;
  level: DivisionLevel;
  /** "Titlul I", "Secțiunea a 2-a"; empty when the source line does not start with a division word. */
  label: string;
  title: string;
  /** Footnote attached to the heading in the source (after a dashed rule). */
  note: string;
  /** Normative text that the source put inside the heading block. */
  body: string;
}

export interface ArticleView {
  type: "article";
  index: number;
  id: string;
  key: string;
  heading: string;
  /** Marginal title ("Izvoarele dreptului civil"), when it can be separated reliably from the paragraphs. */
  marginal: string;
  paragraphs: Array<{ label: string; text: string }> | null;
  /** Whole text, used when the paragraphs do not cover it exactly. */
  text: string;
}

export interface TextView {
  type: "text";
  index: number;
  id: string;
  kind: "preamble" | "annex" | "other" | "article" | "division";
  text: string;
  /** "Anexa nr. 1", for annex blocks. */
  label: string;
}

export type ReaderBlock = DivisionView | ArticleView | TextView;

const DIVISION_WORDS: Array<[RegExp, DivisionLevel]> = [
  [/^partea$/i, 1],
  [/^cartea$/i, 2],
  [/^titlul$/i, 3],
  [/^capitolul$/i, 4],
  [/^secțiunea$|^secţiunea$/i, 5],
  [/^subsecțiunea$|^subsecţiunea$/i, 6],
  [/^paragraful$|^§$/i, 7],
];

const LABEL_RE =
  /^(Partea|Cartea|Titlul|Capitolul|Secțiunea|Subsecțiunea|Paragraful|§)\s+((?:a\s+)?(?:[IVXLCDM]+|\d+|[a-zăâîșț]+|PRELIMINAR|PRELIMINARĂ|UNIC|FINAL|FINALĂ)(?:-[a-zA-Z]+)?(?:\^\d+)?)(?=\s|$)\s*/u;

const NOTE_RULE_RE = /\s-{5,}\s/;

export function divisionLevel(text: string): DivisionLevel {
  const word = text.trim().split(/\s+/, 1)[0] ?? "";
  for (const [re, level] of DIVISION_WORDS) if (re.test(word)) return level;
  return 4;
}

function splitDivision(text: string): Pick<DivisionView, "label" | "title" | "note" | "body"> {
  const m = LABEL_RE.exec(text);
  const label = m ? `${m[1]} ${m[2]}` : "";
  let rest = m ? text.slice(m[0].length) : text;
  let note = "";
  const rule = NOTE_RULE_RE.exec(rest);
  if (rule) {
    note = rest.slice(rule.index + rule[0].length).trim();
    rest = rest.slice(0, rule.index).trim();
  }
  let title = rest.trim();
  let body = "";
  if (title.length > 220) {
    // Some sources put the first provisions inside the heading block. Split at
    // the first numbered provision when it starts early; otherwise show all as body.
    const start = /\s(?=(?:\d+(?:\^\d+)?\.\s|\(\d+\)\s|Art\.\s|Articolul\s))/u.exec(title.slice(0, 240));
    if (start) {
      body = title.slice(start.index + 1);
      title = title.slice(0, start.index);
    } else {
      body = title;
      title = "";
    }
  }
  return { label, title, note, body };
}

function words(s: string): string[] {
  return s.split(/\s+/).filter(Boolean);
}

function viewArticle(block: Extract<DocumentBlock, { kind: "article"; articleKey: string }>, index: number): ArticleView {
  const paras: Paragraph[] = Array.isArray(block.paragraphs) ? block.paragraphs : [];
  let marginal = "";
  let paragraphs: ArticleView["paragraphs"] = null;
  if (paras.length > 0) {
    const joined = words(paras.map((p) => (p.label ? `${p.label} ${p.text}` : p.text)).join(" "));
    const all = words(block.text);
    const tail = all.slice(all.length - joined.length);
    const matches = joined.length <= all.length && tail.every((w, i) => w === joined[i]);
    if (matches) {
      marginal = all.slice(0, all.length - joined.length).join(" ");
      paragraphs = paras.map((p) => ({ label: p.label ?? "", text: p.text }));
      // A long prefix is not a marginal title but text the paragraphs do not cover.
      if (marginal.length > 200) {
        marginal = "";
        paragraphs = null;
      }
    }
  }
  return {
    type: "article",
    index,
    id: `art-${block.articleKey}`,
    key: block.articleKey,
    heading: block.heading,
    marginal,
    paragraphs,
    text: block.text,
  };
}

export function toReaderBlocks(blocks: DocumentBlock[]): ReaderBlock[] {
  return blocks.map((b, index): ReaderBlock => {
    if (b.kind === "article" && typeof b.articleKey === "string" && "heading" in b) return viewArticle(b, index);
    if (b.kind === "division") return { type: "division", index, id: `diviziune-${index}`, level: divisionLevel(b.text), ...splitDivision(b.text) };
    const annex = b.kind === "annex" ? /^(Anexa(?:\s+nr\.)?\s+\S+|ANEXA(?:\s+nr\.)?\s+\S+|Anexă|ANEXĂ)/u.exec(b.text) : null;
    return { type: "text", index, id: b.kind === "annex" ? `anexa-${index}` : `bloc-${index}`, kind: b.kind, text: b.text, label: annex?.[1] ?? "" };
  });
}

/**
 * Splits a text into display lines. The source marks line ends inside a block
 * with " ... " (for example between lettered items) and footnotes with a
 * dashed rule; both are kept and the line break is placed after them.
 */
export function textLines(text: string): string[] {
  return text
    .split(/(?<=\s\.\.\.)\s+|\s+(?=-{5,}\s)|(?<=\s-{5,})\s+/u)
    .map((s) => s.trim())
    .filter(Boolean);
}

export const LIST_MARKER_RE = /^((?:[a-z]|[a-z]\^\d+)\)|\d+(?:\^\d+)?\.(?=\s)|[–—-](?=\s)|\*+\))\s*/u;

// ---------------------------------------------------------------------------
// Pagination of long acts

export interface DocPage {
  number: number;
  start: number;
  end: number; // exclusive
  /** Headings at the start of the page, for navigation labels. */
  label: string;
  firstArticle: string | null;
  lastArticle: string | null;
}

/** Acts longer than this (in characters of text) are split into pages. */
const SPLIT_ABOVE_CHARS = 200_000;
const TARGET_PAGE_CHARS = 120_000;

function blockChars(b: ReaderBlock): number {
  if (b.type === "division") return b.label.length + b.title.length + b.note.length + b.body.length + 40;
  return b.text.length + 60;
}

export function paginate(blocks: ReaderBlock[]): DocPage[] {
  const total = blocks.reduce((n, b) => n + blockChars(b), 0);
  const ranges: Array<[number, number]> = [];
  if (total <= SPLIT_ABOVE_CHARS) {
    ranges.push([0, blocks.length]);
  } else {
    let start = 0;
    let size = 0;
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i]!;
      const prev = blocks[i - 1];
      const atHeadingRun = b.type === "division" && prev?.type !== "division";
      const atAnyBoundary = b.type !== "division" || prev?.type !== "division";
      if (i > start && ((size >= TARGET_PAGE_CHARS && atHeadingRun) || (size >= TARGET_PAGE_CHARS * 2 && atAnyBoundary))) {
        ranges.push([start, i]);
        start = i;
        size = 0;
      }
      size += blockChars(b);
    }
    ranges.push([start, blocks.length]);
    // Avoid a tiny last page.
    const last = ranges[ranges.length - 1]!;
    const lastSize = blocks.slice(last[0], last[1]).reduce((n, b) => n + blockChars(b), 0);
    if (ranges.length > 1 && lastSize < TARGET_PAGE_CHARS / 4) {
      ranges.pop();
      ranges[ranges.length - 1]![1] = blocks.length;
    }
  }
  return ranges.map(([start, end], i) => {
    const slice = blocks.slice(start, end);
    const articles = slice.filter((b): b is ArticleView => b.type === "article");
    const headings: string[] = [];
    for (const b of slice) {
      if (b.type !== "division") break;
      headings.push([b.label, b.title].filter(Boolean).join(" "));
    }
    return {
      number: i + 1,
      start,
      end,
      label: headings.slice(0, 2).join(" · "),
      firstArticle: articles[0]?.key ?? null,
      lastArticle: articles[articles.length - 1]?.key ?? null,
    };
  });
}

export function pageOfBlock(pages: DocPage[], index: number): number {
  return pages.find((p) => index >= p.start && index < p.end)?.number ?? 1;
}

export function pageOfArticle(blocks: ReaderBlock[], pages: DocPage[], key: string): number | null {
  const b = blocks.find((x) => x.type === "article" && x.key === key);
  return b ? pageOfBlock(pages, b.index) : null;
}

// ---------------------------------------------------------------------------
// Table of contents

export interface TocNode {
  division: DivisionView;
  page: number;
  children: TocNode[];
  firstArticle: string | null;
  lastArticle: string | null;
}

export interface TocModel {
  /** Divisions as a tree, with the range of articles under each. */
  tree: TocNode[];
  /** Articles that come before the first division (or all, when there are none). */
  looseArticles: Array<{ key: string; heading: string; page: number }>;
  annexes: Array<{ id: string; label: string; page: number }>;
  articleCount: number;
}

export function buildToc(blocks: ReaderBlock[], pages: DocPage[]): TocModel {
  const tree: TocNode[] = [];
  const stack: TocNode[] = [];
  const looseArticles: TocModel["looseArticles"] = [];
  const annexes: TocModel["annexes"] = [];
  let articleCount = 0;
  for (const b of blocks) {
    if (b.type === "division") {
      const node: TocNode = { division: b, page: pageOfBlock(pages, b.index), children: [], firstArticle: null, lastArticle: null };
      while (stack.length && stack[stack.length - 1]!.division.level >= b.level) stack.pop();
      const parent = stack[stack.length - 1];
      if (parent) parent.children.push(node);
      else tree.push(node);
      stack.push(node);
    } else if (b.type === "article") {
      articleCount++;
      if (stack.length === 0) looseArticles.push({ key: b.key, heading: b.heading, page: pageOfBlock(pages, b.index) });
      for (const n of stack) {
        n.firstArticle ??= b.key;
        n.lastArticle = b.key;
      }
    } else if (b.kind === "annex") {
      annexes.push({ id: b.id, label: b.label || "Anexă", page: pageOfBlock(pages, b.index) });
    }
  }
  return { tree, looseArticles, annexes, articleCount };
}

/** "Art. 1–24", "Art. 7" or "". */
export function articleRange(first: string | null, last: string | null): string {
  if (!first) return "";
  return first === last || !last ? `art. ${displayKey(first)}` : `art. ${displayKey(first)}–${displayKey(last)}`;
}

/** "17^1" → "17¹" for display; duplicates "895#2" → "895 (a doua apariție)". */
export function displayKey(key: string): string {
  const sup: Record<string, string> = { "0": "⁰", "1": "¹", "2": "²", "3": "³", "4": "⁴", "5": "⁵", "6": "⁶", "7": "⁷", "8": "⁸", "9": "⁹" };
  const [main = key, dup] = key.split("#");
  const shown = main.replace(/\^(\d+)/g, (_, d: string) => [...d].map((c) => sup[c] ?? c).join(""));
  return dup ? `${shown} (apariția ${dup})` : shown;
}

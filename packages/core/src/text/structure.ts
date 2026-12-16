import { sha256 } from "../hash.js";
import { collapseWhitespace, splitRawBlocks } from "./normalize.js";

/**
 * Splits a legislative text into structural blocks and articles.
 *
 * Conservative by design: a block is attributed to an article only when it
 * starts with an explicit article heading. Anything else is kept as its own
 * block, so no text is ever silently merged into the wrong article.
 */

export type BlockKind = "preamble" | "division" | "article" | "annex" | "other";

export interface Paragraph {
  label: string;
  text: string;
}

export interface ParsedArticle {
  /**
   * Normalized key: "1", "17^1", "UNIC", "IV". Unique within a document: a
   * repeated heading gets "#2", "#3" ... appended and `occurrence` > 1.
   */
  key: string;
  /** Key without the occurrence suffix. */
  baseKey: string;
  /** 1 for the first article with this baseKey, 2 for a repeat, ... */
  occurrence: number;
  /** Article number for ordering checks; null for "articol unic". */
  number: number | null;
  /** Superscript index for "17^1" style articles. */
  index: number | null;
  heading: string;
  content: string;
  contentHash: string;
  paragraphs: Paragraph[];
  /** True when "(n)" markers were found but numbering was not 1..n. */
  paragraphNumberingIrregular: boolean;
  position: number;
}

export interface StructureBlock {
  kind: BlockKind;
  text: string;
  articleKey?: string;
}

export interface DocumentStructure {
  blocks: StructureBlock[];
  articles: ParsedArticle[];
}

// Numbers may carry thousands separators: "Articolul 1.381", "Articolul 1 074".
const ARTICLE_HEADING = /^(?:Articolul|ARTICOLUL|Art\.)\s+(\d{1,3}(?:[. ]\d{3})+(?!\d)|\d+)(?:\s*\^\s*(\d+)|\s*¹|\s*²|\s*³)?(?=[\s.:\-–]|$)/u;
const SINGLE_ARTICLE = /^(?:Articol|Articolul)\s+unic(?!\p{L})/iu;
// Amending acts number their articles with Roman numerals: "Articolul I", "Articolul IV".
const ROMAN_ARTICLE = /^(?:Articolul|ARTICOLUL|Art\.)\s+([IVXLC]+)(?=[\s.:\-–]|$)/u;
const DIVISION = /^(?:CARTEA|Cartea|TITLUL|Titlul|CAPITOLUL|Capitolul|SEC[ȚT]IUNEA|Sec[țt]iunea|PARTEA|Partea|PARAGRAFUL|Paragraful)(?!\p{L})/u;
const ANNEX = /^(?:ANEX[AĂ]|Anex[aă])(?!\p{L})/u;
const SUPERSCRIPT: Record<string, number> = { "¹": 1, "²": 2, "³": 3 };

export interface ParseStructureOptions {
  /**
   * False for documents that are not article-structured (court decisions,
   * communiqués). Their "Articolul ..." headings quote other acts and must not
   * become articles of the quoting document.
   */
  extractArticles?: boolean;
}

export function parseStructure(text: string, options: ParseStructureOptions = {}): DocumentStructure {
  const extractArticles = options.extractArticles ?? true;
  const rawBlocks = splitRawBlocks(text);
  const blocks: StructureBlock[] = [];
  const articles: ParsedArticle[] = [];
  const occurrences = new Map<string, number>();
  let seenArticle = false;
  let inAnnex = false;
  // Highest article number seen outside annexes. Codes such as Codul fiscal
  // place annexes between titles; an article that continues this numbering
  // ends the annex, while an annex's own "Articolul 1" does not.
  let lastMainNumber = 0;
  // Last article number of the annex's own sequence (a protocol or regulation
  // that starts again at "Articolul 1"), 0 if it has none. An article that
  // continues that sequence stays in the annex even when it is also past the
  // main sequence.
  let annexLastNumber = 0;
  // Amending acts number their own articles "Articolul I", "II" ... or have a
  // single "Articol unic". An arabic "Articolul 29" after such a heading is the
  // text being inserted into another act, so it stays inside the current
  // article instead of becoming an article of this document.
  let quotingArticle: { article: ParsedArticle; rawBody: string } | null = null;

  for (const raw of rawBlocks) {
    const flat = collapseWhitespace(raw);
    const art = extractArticles ? ARTICLE_HEADING.exec(flat) : null;
    const single = extractArticles ? SINGLE_ARTICLE.exec(flat) : null;
    const roman = !extractArticles || art || single ? null : ROMAN_ARTICLE.exec(flat);

    if (ANNEX.test(flat)) {
      inAnnex = true;
      annexLastNumber = 0;
      blocks.push({ kind: "annex", text: flat });
      continue;
    }

    if (inAnnex && art) {
      const n = Number(art[1]!.replace(/[. ]/g, ""));
      const continuesAnnex = annexLastNumber > 0 && n === annexLastNumber + 1;
      if (n <= lastMainNumber || continuesAnnex) annexLastNumber = n;
      else if (lastMainNumber > 0) inAnnex = false;
    }

    if (!inAnnex && art && quotingArticle) {
      quotingArticle.rawBody += `\n${raw}`;
      setArticleBody(quotingArticle.article, quotingArticle.rawBody);
      blocks.push({ kind: "article", text: flat, articleKey: quotingArticle.article.key });
      continue;
    }

    if (!inAnnex && (art || single || roman)) {
      seenArticle = true;
      let key: string;
      let number: number | null = null;
      let index: number | null = null;
      let heading: string;
      if (art) {
        number = Number(art[1]!.replace(/[. ]/g, ""));
        lastMainNumber = Math.max(lastMainNumber, number);
        const supMatch = /[¹²³]/.exec(art[0]);
        index = art[2] ? Number(art[2]) : supMatch ? (SUPERSCRIPT[supMatch[0]] ?? null) : null;
        key = index !== null ? `${number}^${index}` : String(number);
        heading = art[0].trim();
      } else if (single) {
        key = "UNIC";
        heading = single[0].trim();
      } else {
        // Roman-numbered articles get their own key space and no numeric order checks.
        key = roman![1]!;
        heading = roman![0].trim();
      }
      const baseKey = key;
      const occurrence = (occurrences.get(baseKey) ?? 0) + 1;
      occurrences.set(baseKey, occurrence);
      if (occurrence > 1) key = `${baseKey}#${occurrence}`;
      const headingLength = (art ?? single ?? roman)![0].length;
      const rawBody = stripLeadingHeading(raw, headingLength, flat);
      const article: ParsedArticle = {
        key,
        baseKey,
        occurrence,
        number,
        index,
        heading,
        content: "",
        contentHash: "",
        paragraphs: [],
        paragraphNumberingIrregular: false,
        position: articles.length,
      };
      setArticleBody(article, rawBody);
      articles.push(article);
      quotingArticle = art ? null : { article, rawBody };
      blocks.push({ kind: "article", text: flat, articleKey: key });
      continue;
    }

    if (!inAnnex && extractArticles && DIVISION.test(flat)) {
      blocks.push({ kind: "division", text: flat });
      continue;
    }

    blocks.push({ kind: inAnnex ? "annex" : seenArticle || !extractArticles ? "other" : "preamble", text: flat });
  }

  return { blocks, articles };
}

function setArticleBody(article: ParsedArticle, rawBody: string): void {
  const { paragraphs, irregular } = parseParagraphs(rawBody);
  article.content = collapseWhitespace(rawBody);
  article.contentHash = sha256(article.content);
  article.paragraphs = paragraphs;
  article.paragraphNumberingIrregular = irregular;
}

/** Remove the heading from the raw block while keeping the body's internal spacing. */
function stripLeadingHeading(raw: string, flatHeadingLength: number, flat: string): string {
  const headingWords = flat.slice(0, flatHeadingLength).trim().split(" ").length;
  let rest = raw.replace(/^\s+/, "");
  for (let i = 0; i < headingWords; i++) {
    rest = rest.replace(/^\S+\s*/, "");
  }
  return rest;
}

/**
 * Paragraph markers "(1)", "(2)" are recognised only at the start of the body
 * or after a run of 2+ spaces / a newline, which is how the source separates
 * paragraphs. In-sentence references such as "alin. (1)" have a single space.
 */
export function parseParagraphs(rawBody: string): { paragraphs: Paragraph[]; irregular: boolean } {
  const marker = /(?:^|\n|[ \t]{2,})\((\d+(?:\^\d+)?)\)(?=\s)/g;
  const hits: Array<{ label: string; start: number; bodyStart: number }> = [];
  for (let m = marker.exec(rawBody); m; m = marker.exec(rawBody)) {
    const labelStart = m.index + m[0].indexOf("(");
    hits.push({ label: `(${m[1]})`, start: labelStart, bodyStart: m.index + m[0].length });
  }
  if (hits.length < 2) {
    return { paragraphs: [], irregular: false };
  }
  // Base numbers must run 1, 2, 3 ...; "^n" variants may appear in between.
  let expected = 1;
  let irregular = false;
  for (const h of hits) {
    const base = Number(/\((\d+)/.exec(h.label)![1]);
    const isVariant = h.label.includes("^");
    if (isVariant) {
      if (base !== expected - 1) irregular = true;
    } else if (base === expected) {
      expected++;
    } else {
      irregular = true;
    }
  }
  if (irregular) {
    return { paragraphs: [], irregular: true };
  }
  const paragraphs = hits.map((h, i) => ({
    label: h.label,
    text: collapseWhitespace(rawBody.slice(h.bodyStart, hits[i + 1]?.start ?? rawBody.length)),
  }));
  return { paragraphs, irregular: false };
}

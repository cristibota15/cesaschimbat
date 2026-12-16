import { diffArrays, diffWordsWithSpace } from "diff";

export type CompareChunk =
  | { type: "same"; text: string }
  | { type: "skip"; blocks: number }
  | { type: "added"; text: string }
  | { type: "removed"; text: string }
  | { type: "changed"; parts: Array<{ type: "same" | "added" | "removed"; text: string }> };

const CONTEXT = 1;
/** Word diff only for blocks of reasonable size; larger ones are shown as removed + added. */
const MAX_WORD_DIFF_CHARS = 20_000;

/**
 * Compares two normalized texts block by block (blocks are separated by blank
 * lines, which is how sources mark paragraphs). Unchanged runs are collapsed
 * to CONTEXT blocks on each side. A removed block directly followed by an
 * added one is shown as one changed block with word-level detail.
 */
export function compareTexts(a: string, b: string): { identical: boolean; stats: { added: number; removed: number; changed: number }; chunks: CompareChunk[] } {
  const blocksA = split(a);
  const blocksB = split(b);
  const parts = diffArrays(blocksA, blocksB);
  const raw: CompareChunk[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    const next = parts[i + 1];
    if (p.removed && next?.added && p.value.length === next.value.length) {
      p.value.forEach((oldBlock, j) => {
        const newBlock = next.value[j]!;
        if (oldBlock.length + newBlock.length > MAX_WORD_DIFF_CHARS) {
          raw.push({ type: "removed", text: oldBlock }, { type: "added", text: newBlock });
        } else {
          raw.push({
            type: "changed",
            parts: diffWordsWithSpace(oldBlock, newBlock).map((w) => ({ type: w.added ? "added" : w.removed ? "removed" : "same", text: w.value })),
          });
        }
      });
      i++;
      continue;
    }
    for (const text of p.value) raw.push({ type: p.added ? "added" : p.removed ? "removed" : "same", text });
  }

  const stats = {
    added: raw.filter((c) => c.type === "added").length,
    removed: raw.filter((c) => c.type === "removed").length,
    changed: raw.filter((c) => c.type === "changed").length,
  };
  const chunks: CompareChunk[] = [];
  const isChange = (c: CompareChunk | undefined) => c !== undefined && c.type !== "same";
  let skipped = 0;
  raw.forEach((c, i) => {
    const near = isChange(c) || raw.slice(Math.max(0, i - CONTEXT), i + CONTEXT + 1).some(isChange);
    if (near) {
      if (skipped) chunks.push({ type: "skip", blocks: skipped });
      skipped = 0;
      chunks.push(c);
    } else skipped++;
  });
  if (skipped) chunks.push({ type: "skip", blocks: skipped });
  return { identical: stats.added + stats.removed + stats.changed === 0, stats, chunks };
}

function split(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export type WordPart = { type: "same" | "added" | "removed"; text: string };

/** "(6) ", "a) ", "12. ", "12^1. " at the start of a provision. */
const LEADING_LABEL = /^(?:\(\d+(?:\^\d+)?\)|[a-z](?:\^\d+)?\)|\d+(?:\^\d+)?\.)\s+/u;

/** Above this many characters (both sides), texts are compared line by line first. */
const WORD_DIFF_MAX_CHARS = 4_000;

function wordParts(a: string, b: string): WordPart[] {
  return diffWordsWithSpace(a, b).map((w) => ({ type: w.added ? "added" : w.removed ? "removed" : "same", text: w.value }));
}

/** Joins neighbouring parts of the same type. */
function merge(parts: WordPart[]): WordPart[] {
  const out: WordPart[] = [];
  for (const p of parts) {
    const last = out[out.length - 1];
    if (last && last.type === p.type) last.text += p.text;
    else if (p.text) out.push({ ...p });
  }
  return out;
}

/**
 * Line by line (a provision's text has one sub-unit per line), then word by
 * word inside a changed line. A word diff over a whole long text costs
 * O(N·D): on a 200 000-character annex it held the event loop for minutes.
 */
function lineParts(a: string, b: string): WordPart[] {
  const withBreaks = (lines: string[], last: boolean) => lines.map((l, i) => (last && i === lines.length - 1 ? l : `${l}\n`));
  const la = a.split("\n");
  const lb = b.split("\n");
  const out: WordPart[] = [];
  const chunks = diffArrays(la, lb);
  let seenA = 0;
  let seenB = 0;
  for (let i = 0; i < chunks.length; i++) {
    const c = chunks[i]!;
    const next = chunks[i + 1];
    if (c.removed && next?.added) {
      const oldLines = withBreaks(c.value, seenA + c.value.length === la.length);
      const newLines = withBreaks(next.value, seenB + next.value.length === lb.length);
      const paired = Math.min(oldLines.length, newLines.length);
      for (let j = 0; j < paired; j++) {
        const o = oldLines[j]!;
        const n = newLines[j]!;
        if (o.length + n.length <= WORD_DIFF_MAX_CHARS) out.push(...wordParts(o, n));
        else out.push({ type: "removed", text: o }, { type: "added", text: n });
      }
      for (const o of oldLines.slice(paired)) out.push({ type: "removed", text: o });
      for (const n of newLines.slice(paired)) out.push({ type: "added", text: n });
      seenA += c.value.length;
      seenB += next.value.length;
      i++;
      continue;
    }
    if (!c.added && !c.removed) {
      // Shared lines. The break after the last one belongs to whichever side goes on.
      const endA = seenA + c.value.length === la.length;
      const endB = seenB + c.value.length === lb.length;
      for (const line of withBreaks(c.value, true)) out.push({ type: "same", text: line });
      if (!endA && !endB) out.push({ type: "same", text: "\n" });
      else if (!endA) out.push({ type: "removed", text: "\n" });
      else if (!endB) out.push({ type: "added", text: "\n" });
      seenA += c.value.length;
      seenB += c.value.length;
      continue;
    }
    const type = c.added ? "added" : "removed";
    const last = c.added ? seenB + c.value.length === lb.length : seenA + c.value.length === la.length;
    for (const line of withBreaks(c.value, last)) out.push({ type, text: line });
    if (!c.added) seenA += c.value.length;
    if (!c.removed) seenB += c.value.length;
  }
  return merge(out);
}

/**
 * Word-level differences between the old and new text of one provision. The
 * shared leading label ("(6) ") is kept out of the comparison so it is not
 * shown as changed. Long texts are compared line by line first. Null when
 * either side is missing.
 */
export function compareProvision(oldText: string | null, newText: string | null): WordPart[] | null {
  if (oldText === null || newText === null) return null;
  const la = LEADING_LABEL.exec(oldText)?.[0];
  const lb = LEADING_LABEL.exec(newText)?.[0];
  // Only an identical label is kept apart: "11. " and "11.\n" differ, and each side must read back exactly.
  const label = la && la === lb ? lb : "";
  const a = oldText.slice(label.length);
  const b = newText.slice(label.length);
  const parts = a.length + b.length <= WORD_DIFF_MAX_CHARS ? wordParts(a, b) : lineParts(a, b);
  return label ? [{ type: "same", text: label }, ...parts] : parts;
}

/**
 * Text normalization for Romanian legislative text.
 *
 * Normalization only changes representation, never wording:
 * - Unicode NFC.
 * - Cedilla forms (ş ţ Ş Ţ, U+015F/U+0163/U+015E/U+0162) become the correct
 *   comma-below forms (ș ț Ș Ț). The portal mixes both in the same record.
 * - Non-breaking and other exotic spaces become plain spaces.
 * - Runs of whitespace collapse to one space inside a block.
 *
 * Block boundaries in legislatie.just.ro texts are lines containing only "+".
 * They are kept as blank-line separated blocks.
 */

const CEDILLA_TO_COMMA: Record<string, string> = {
  "ş": "ș",
  "ţ": "ț",
  "Ş": "Ș",
  "Ţ": "Ț",
};

export function fixRomanianDiacritics(input: string): string {
  return input.replace(/[şţŞŢ]/g, (c) => CEDILLA_TO_COMMA[c] ?? c);
}

export function normalizeSpaces(input: string): string {
  return input.replace(/[\u00A0\u2000-\u200B\u202F\u205F\u3000\uFEFF]/g, " ");
}

/** Collapse all whitespace (including newlines) to single spaces. */
export function collapseWhitespace(input: string): string {
  return input.replace(/\s+/g, " ").trim();
}

/** Normalize a short single-line value (title, authority). */
export function normalizeInline(input: string): string {
  return collapseWhitespace(fixRomanianDiacritics(normalizeSpaces(input.normalize("NFC"))));
}

const BLOCK_SEPARATOR = /\n[ \t]*\+[ \t]*(?:\n|$)/;

/** Split a source text into raw blocks, preserving inner whitespace. */
export function splitRawBlocks(text: string): string[] {
  const prepared = fixRomanianDiacritics(normalizeSpaces(text.normalize("NFC"))).replace(/\r\n?/g, "\n");
  return prepared
    .split(BLOCK_SEPARATOR)
    .map((b) => b.replace(/^\s+|\s+$/g, ""))
    .filter((b) => b.length > 0);
}

/** Normalized document text: one collapsed paragraph per source block. */
export function normalizeDocumentText(text: string): string {
  return splitRawBlocks(text).map(collapseWhitespace).join("\n\n");
}

/** Lowercase, strip diacritics. For matching only, never for storage of text. */
export function foldForMatching(input: string): string {
  return fixRomanianDiacritics(input)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

/**
 * Detects "?" used as a replacement character, e.g. "Pre?edintele" or "?i".
 * The portal returns some fields with diacritics already lost on its side.
 * A "?" that ends a word is treated as a real question mark.
 */
export function hasEncodingLoss(input: string): boolean {
  return /\p{L}\?\p{L}|(?<![\p{L}\p{N}])\?\p{L}/u.test(input);
}

/**
 * If `damaged` (with "?" replacement characters) matches a span of `intact`
 * letter for letter, return the intact span. Otherwise null.
 */
export function repairFromIntact(damaged: string, intact: string): string | null {
  const pattern = damaged
    .split("?")
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    .join("\\p{L}");
  const re = new RegExp(`(?<![\\p{L}])${pattern}(?![\\p{L}])`, "iu");
  const match = re.exec(intact);
  if (!match) return null;
  // Keep the casing of the damaged field (the intact one may be uppercase).
  const repaired = [...match[0]]
    .map((ch, i) => {
      const original = [...damaged][i];
      if (original === undefined || original === "?") {
        const prev = [...damaged][i - 1] ?? "";
        const next = [...damaged][i + 1] ?? "";
        const lowerContext = prev === prev.toLowerCase() && next === next.toLowerCase();
        return lowerContext ? ch.toLowerCase() : ch;
      }
      return original;
    })
    .join("");
  return repaired;
}

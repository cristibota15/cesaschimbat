import { describe, expect, it } from "vitest";
import {
  fixRomanianDiacritics,
  foldForMatching,
  hasEncodingLoss,
  normalizeDocumentText,
  normalizeInline,
  repairFromIntact,
  splitRawBlocks,
} from "../../src/text/normalize.js";

describe("fixRomanianDiacritics", () => {
  it("converts cedilla to comma-below", () => {
    expect(fixRomanianDiacritics("şţŞŢ")).toBe("șțȘȚ");
  });

  it("leaves other characters alone", () => {
    expect(fixRomanianDiacritics("ăâî șț abc")).toBe("ăâî șț abc");
  });
});

describe("normalizeInline", () => {
  it("collapses spaces, NBSP and newlines", () => {
    expect(normalizeInline("  a   b\n\n c\t d  ")).toBe("a b c d");
  });

  it("applies NFC", () => {
    expect(normalizeInline("ă")).toBe("ă");
  });

  it("fixes cedilla diacritics", () => {
    expect(normalizeInline("Ştefan Ţepeş")).toBe("Ștefan Țepeș");
  });
});

describe("splitRawBlocks", () => {
  it("splits on lines containing only +", () => {
    expect(splitRawBlocks("a\n\t\t + \n b")).toEqual(["a", "b"]);
    expect(splitRawBlocks("a\n+\nb\n+\nc")).toEqual(["a", "b", "c"]);
  });

  it("does not split on an inline +", () => {
    expect(splitRawBlocks("2 + 2")).toEqual(["2 + 2"]);
    expect(splitRawBlocks("a\n2 + 2\nb")).toEqual(["a\n2 + 2\nb"]);
  });

  it("handles CRLF and drops empty blocks", () => {
    expect(splitRawBlocks("a\r\n+\r\nb\r\n+\r\n")).toEqual(["a", "b"]);
    expect(splitRawBlocks("  \n")).toEqual([]);
  });

  it("preserves inner whitespace", () => {
    expect(splitRawBlocks("a  b\n  c")).toEqual(["a  b\n  c"]);
  });
});

describe("normalizeDocumentText", () => {
  it("joins collapsed blocks with a blank line", () => {
    expect(normalizeDocumentText("a  b\nc\n+\n d e ")).toBe("a b c\n\nd e");
  });
});

describe("foldForMatching", () => {
  it("lowercases and strips diacritics", () => {
    expect(foldForMatching("Ședința ŞI")).toBe("sedinta si");
    expect(foldForMatching("ĂÂÎȘȚ")).toBe("aaist");
  });
});

describe("hasEncodingLoss", () => {
  it.each(["Pre?edintele", "Agen?ia", "Cadastru ?i Publicitate", "?tefan"])("detects loss in %s", (s) => {
    expect(hasEncodingLoss(s)).toBe(true);
  });

  it.each(["Președintele", "", "? start", "a ? b", "Ce?", "Ce faci? Bine"])("no loss in %j", (s) => {
    expect(hasEncodingLoss(s)).toBe(false);
  });
});

describe("repairFromIntact", () => {
  it("repairs a single damaged word", () => {
    expect(repairFromIntact("Pre?edintele României", "Președintele României")).toBe("Președintele României");
  });

  it("repairs multiple damaged characters", () => {
    expect(
      repairFromIntact(
        "Agen?ia Na?ională de Cadastru ?i Publicitate Imobiliară",
        "Agenția Națională de Cadastru și Publicitate Imobiliară",
      ),
    ).toBe("Agenția Națională de Cadastru și Publicitate Imobiliară");
  });

  it("finds a span inside a longer intact string", () => {
    expect(repairFromIntact("Pre?edintele", "Cabinetul Președintelui și Președintele țării")).toBe("Președintele");
  });

  it("uses lowercase for replaced chars in lowercase context of an uppercase source", () => {
    expect(repairFromIntact("Pre?edintele României", "PREȘEDINTELE ROMÂNIEI")).toBe("Președintele României");
  });

  it("returns null when nothing matches", () => {
    expect(repairFromIntact("Pre?edintele", "Guvernul României")).toBeNull();
  });

  it("does not match inside a longer word", () => {
    expect(repairFromIntact("Pre?edinte", "Președintele")).toBeNull();
  });
});

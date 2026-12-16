import { describe, expect, it } from "vitest";
import { baseActSlug, slugify } from "../../src/text/slug.js";

describe("slugify", () => {
  it("strips diacritics and lowercases", () => {
    expect(slugify("Codul muncii")).toBe("codul-muncii");
    expect(slugify("Ordonanță de urgență")).toBe("ordonanta-de-urgenta");
    expect(slugify("ŞTIRI ŢARĂ")).toBe("stiri-tara");
  });

  it("replaces punctuation with single hyphens", () => {
    expect(slugify("  Legea nr. 53/2003, (republicată)!  ")).toBe("legea-nr-53-2003-republicata");
  });

  it("limits words", () => {
    expect(slugify("a b c d e", 3)).toBe("a-b-c");
    expect(slugify("a b c d e")).toBe("a-b-c-d-e");
  });

  it("returns empty string for no content", () => {
    expect(slugify("")).toBe("");
    expect(slugify("---")).toBe("");
  });
});

describe("baseActSlug", () => {
  it("builds type-number-year", () => {
    expect(baseActSlug({ actType: "LEGE", actNumber: "53", actYear: 2003 })).toBe("legea-53-2003");
  });

  it("appends the common name", () => {
    expect(baseActSlug({ actType: "LEGE", actNumber: "53", actYear: 2003, commonName: "Codul muncii" })).toBe(
      "legea-53-2003-codul-muncii",
    );
  });

  it("limits common name to 6 words", () => {
    expect(
      baseActSlug({ actType: "LEGE", actNumber: "1", actYear: 2000, commonName: "a b c d e f g h" }),
    ).toBe("legea-1-2000-a-b-c-d-e-f");
  });

  it("uses hg for HOTARARE_GUVERN", () => {
    expect(baseActSlug({ actType: "HOTARARE_GUVERN", actNumber: "10", actYear: 2020 })).toBe("hg-10-2020");
  });

  it("omits null number and year", () => {
    expect(baseActSlug({ actType: "LEGE", actNumber: null, actYear: 2003 })).toBe("legea-2003");
    expect(baseActSlug({ actType: "LEGE", actNumber: "53", actYear: null })).toBe("legea-53");
    expect(baseActSlug({ actType: "CONSTITUTIE", actNumber: null, actYear: null })).toBe("constitutia");
  });

  it("slugifies the number", () => {
    expect(baseActSlug({ actType: "LEGE", actNumber: "53/A", actYear: 2003 })).toBe("legea-53-a-2003");
  });
});

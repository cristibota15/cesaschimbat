import { describe, expect, it } from "vitest";
import { ACT_TYPE_SLUG, mapActType } from "../../src/text/act-type.js";

describe("mapActType", () => {
  const cases: Array<[string, string | undefined, string]> = [
    ["LEGE", undefined, "LEGE"],
    ["Lege", undefined, "LEGE"],
    ["DECRET", undefined, "DECRET"],
    ["DECRET-LEGE", undefined, "DECRET_LEGE"],
    ["ORDIN", undefined, "ORDIN"],
    ["HOTĂRÂRE", "Guvernul", "HOTARARE_GUVERN"],
    ["HOTĂRÂRE", "Guvernul României", "HOTARARE_GUVERN"],
    ["HOTĂRÂRE", "Senatul", "HOTARARE"],
    ["HOTĂRÂRE", undefined, "HOTARARE"],
    ["ORDONANȚĂ DE URGENȚĂ", undefined, "ORDONANTA_URGENTA"],
    ["ORDONANŢĂ DE URGENŢĂ", undefined, "ORDONANTA_URGENTA"],
    ["ORDONANȚĂ", undefined, "ORDONANTA"],
    ["DECIZIE", "Curtea Constituțională", "DECIZIE_CCR"],
    ["DECIZIE", undefined, "DECIZIE"],
    ["COD", undefined, "COD"],
    ["CONSTITUȚIE", undefined, "CONSTITUTIE"],
    ["LEGE CONSTITUȚIONALĂ", undefined, "LEGE_CONSTITUTIONALA"],
    ["CIRCULARĂ", undefined, "OTHER"],
  ];

  it.each(cases)("%s (issuer %s) -> %s", (raw, issuer, expected) => {
    expect(mapActType(raw, issuer)).toBe(expected);
  });

  it("tolerates extra whitespace", () => {
    expect(mapActType("  ORDONANȚĂ   DE  URGENȚĂ ")).toBe("ORDONANTA_URGENTA");
  });

  it("has a slug for every returned value", () => {
    for (const [raw, issuer] of cases) {
      expect(ACT_TYPE_SLUG[mapActType(raw, issuer) as keyof typeof ACT_TYPE_SLUG]).toBeTruthy();
    }
  });
});

describe("ACT_TYPE_SLUG", () => {
  it("has unique, non-empty slugs", () => {
    const values = Object.values(ACT_TYPE_SLUG);
    expect(values.every((v) => v.length > 0)).toBe(true);
    expect(new Set(values).size).toBe(values.length);
  });
});

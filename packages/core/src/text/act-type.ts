import type { ActType } from "@lege/db";
import { foldForMatching } from "./normalize.js";

/**
 * Maps the source's act type label (TipAct) to our enum.
 * Unknown labels map to OTHER; the raw label is always stored next to it.
 */
const RULES: Array<[RegExp, ActType]> = [
  [/^constitutia\b|^constitutie\b/, "CONSTITUTIE"],
  [/^cod(ul)?\b/, "COD"],
  [/^lege constitutionala\b/, "LEGE_CONSTITUTIONALA"],
  [/^lege\b|^legea\b/, "LEGE"],
  [/^ordonanta de urgenta\b|^ordonanta urgenta\b/, "ORDONANTA_URGENTA"],
  [/^ordonanta\b/, "ORDONANTA"],
  [/^decret[- ]lege\b/, "DECRET_LEGE"],
  [/^decret\b/, "DECRET"],
  [/^hotarare\b/, "HOTARARE"],
  [/^ordin\b/, "ORDIN"],
  [/^decizie\b/, "DECIZIE"],
  [/^regulament\b/, "REGULAMENT"],
  [/^norm[ae]\b/, "NORMA"],
  [/^instructiuni\b/, "INSTRUCTIUNI"],
  [/^metodologie\b/, "METODOLOGIE"],
  [/^rectificare\b|^rectificari\b/, "RECTIFICARE"],
  [/^anexa\b/, "ANEXA"],
  [/^comunicat\b/, "COMUNICAT"],
];

export function mapActType(rawActType: string, issuingAuthority?: string | null): ActType {
  const folded = foldForMatching(rawActType).replace(/\s+/g, " ").trim();
  for (const [re, type] of RULES) {
    if (re.test(folded)) {
      if (type === "HOTARARE" && issuingAuthority && /^guvernul\b/.test(foldForMatching(issuingAuthority))) {
        return "HOTARARE_GUVERN";
      }
      if (type === "DECIZIE" && issuingAuthority && /curtea constitutionala/.test(foldForMatching(issuingAuthority))) {
        return "DECIZIE_CCR";
      }
      return type;
    }
  }
  return "OTHER";
}

/** Normative act types whose text is organised in articles. */
export const ARTICLE_BEARING_TYPES: ReadonlySet<ActType> = new Set<ActType>([
  "CONSTITUTIE",
  "COD",
  "LEGE",
  "LEGE_CONSTITUTIONALA",
  "ORDONANTA_URGENTA",
  "ORDONANTA",
  "HOTARARE_GUVERN",
  "HOTARARE",
  "DECRET",
  "DECRET_LEGE",
  "ORDIN",
  "REGULAMENT",
  "NORMA",
  "INSTRUCTIUNI",
  "METODOLOGIE",
]);

/** Romanian slug prefix used in public URLs ("legea", "hg", "oug"). */
export const ACT_TYPE_SLUG: Record<ActType, string> = {
  CONSTITUTIE: "constitutia",
  COD: "codul",
  LEGE: "legea",
  LEGE_CONSTITUTIONALA: "legea-constitutionala",
  ORDONANTA_URGENTA: "oug",
  ORDONANTA: "og",
  HOTARARE_GUVERN: "hg",
  HOTARARE: "hotararea",
  DECRET: "decretul",
  DECRET_LEGE: "decretul-lege",
  ORDIN: "ordinul",
  DECIZIE: "decizia",
  DECIZIE_CCR: "decizia-ccr",
  REGULAMENT: "regulamentul",
  NORMA: "norma",
  INSTRUCTIUNI: "instructiunile",
  METODOLOGIE: "metodologia",
  RECTIFICARE: "rectificarea",
  ANEXA: "anexa",
  COMUNICAT: "comunicatul",
  OTHER: "actul",
};

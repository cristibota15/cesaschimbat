import type { ActType, ValidationStatus, VersionKind, WatchRelationKind } from "./types";

interface ActTypeInfo {
  label: string;
  plural: string;
  /** URL segment used by /categorii/[tip]. */
  slug: string;
}

export const ACT_TYPES: Record<ActType, ActTypeInfo> = {
  CONSTITUTIE: { label: "Constituție", plural: "Constituția", slug: "constitutie" },
  COD: { label: "Cod", plural: "Coduri", slug: "coduri" },
  LEGE: { label: "Lege", plural: "Legi", slug: "legi" },
  LEGE_CONSTITUTIONALA: { label: "Lege constituțională", plural: "Legi constituționale", slug: "legi-constitutionale" },
  ORDONANTA_URGENTA: { label: "Ordonanță de urgență", plural: "Ordonanțe de urgență", slug: "ordonante-de-urgenta" },
  ORDONANTA: { label: "Ordonanță", plural: "Ordonanțe", slug: "ordonante" },
  HOTARARE_GUVERN: { label: "Hotărâre a Guvernului", plural: "Hotărâri ale Guvernului", slug: "hotarari-ale-guvernului" },
  HOTARARE: { label: "Hotărâre", plural: "Hotărâri", slug: "hotarari" },
  DECRET: { label: "Decret", plural: "Decrete", slug: "decrete" },
  DECRET_LEGE: { label: "Decret-lege", plural: "Decrete-lege", slug: "decrete-lege" },
  ORDIN: { label: "Ordin", plural: "Ordine", slug: "ordine" },
  DECIZIE: { label: "Decizie", plural: "Decizii", slug: "decizii" },
  DECIZIE_CCR: { label: "Decizie a Curții Constituționale", plural: "Decizii ale Curții Constituționale", slug: "decizii-ccr" },
  REGULAMENT: { label: "Regulament", plural: "Regulamente", slug: "regulamente" },
  NORMA: { label: "Normă", plural: "Norme", slug: "norme" },
  INSTRUCTIUNI: { label: "Instrucțiuni", plural: "Instrucțiuni", slug: "instructiuni" },
  METODOLOGIE: { label: "Metodologie", plural: "Metodologii", slug: "metodologii" },
  RECTIFICARE: { label: "Rectificare", plural: "Rectificări", slug: "rectificari" },
  ANEXA: { label: "Anexă", plural: "Anexe", slug: "anexe" },
  COMUNICAT: { label: "Comunicat", plural: "Comunicate", slug: "comunicate" },
  OTHER: { label: "Alt act", plural: "Alte acte", slug: "alte-acte" },
};

export const ACT_TYPE_ORDER = Object.keys(ACT_TYPES) as ActType[];

export function isActType(value: string | undefined | null): value is ActType {
  return !!value && Object.hasOwn(ACT_TYPES, value);
}

export function actTypeLabel(type: string): string {
  return isActType(type) ? ACT_TYPES[type].label : type;
}

export function actTypeFromSlug(slug: string): ActType | null {
  return ACT_TYPE_ORDER.find((t) => ACT_TYPES[t].slug === slug) ?? null;
}

type Tone = "ok" | "neutral" | "warn" | "bad";

interface StatusInfo {
  label: string;
  tone: Tone;
  /** One or two sentences, in plain Romanian, of what the status means for the reader. */
  explanation: string;
}

export const VALIDATION_STATUS: Record<ValidationStatus, StatusInfo> = {
  VERIFIED: {
    label: "Text verificat cu sursa oficială",
    tone: "ok",
    explanation:
      "Textul stocat corespunde celui returnat de sursa oficială și a trecut verificările de structură. Verificarea nu arată dacă actul este în vigoare.",
  },
  PENDING: {
    label: "Neverificat",
    tone: "neutral",
    explanation: "Textul nu provine dintr-o sursă oficială confirmată, de aceea nu a fost marcat ca verificat.",
  },
  REQUIRES_REVIEW: {
    label: "În curs de verificare",
    tone: "warn",
    explanation: "Verificările automate au găsit probleme care trebuie analizate de o persoană înainte ca textul să fie considerat verificat.",
  },
  CONFLICTING_SOURCES: {
    label: "Surse contradictorii",
    tone: "bad",
    explanation: "Sursa a returnat un text diferit de cel stocat anterior. Până la clarificare, consultați textul oficial.",
  },
  POTENTIALLY_OUTDATED: {
    label: "Posibil neactualizat",
    tone: "warn",
    explanation: "Textul nu a mai fost reconfirmat cu sursa în intervalul obișnuit. Este posibil ca sursa să conțină între timp o formă mai nouă.",
  },
  FAILED_VALIDATION: {
    label: "Probleme de structură detectate",
    tone: "bad",
    explanation: "Verificările automate au găsit erori (de exemplu articole duplicate sau numerotare în neordine). Textul poate fi incomplet sau greșit împărțit.",
  },
};

interface KindInfo {
  label: string;
  /** Whether the text is one published in Monitorul Oficial as such. */
  official: boolean;
  explanation: string;
}

export const VERSION_KIND: Record<VersionKind, KindInfo> = {
  ORIGINAL: {
    label: "Text publicat în Monitorul Oficial",
    official: true,
    explanation: "Textul actului așa cum a fost publicat inițial, fără modificările ulterioare.",
  },
  REPUBLICATION: {
    label: "Republicare",
    official: true,
    explanation: "Textul republicat în Monitorul Oficial, care include modificările de până la data republicării, nu și pe cele ulterioare.",
  },
  CONSOLIDATED: {
    label: "Formă consolidată neoficială",
    official: false,
    explanation:
      "Sursa indică faptul că textul integrează modificări ulterioare. Formele consolidate nu sunt oficiale și nu pot fi citate în documente oficiale.",
  },
  CORRECTION: {
    label: "Rectificare",
    official: true,
    explanation: "Text care corectează erori materiale dintr-o publicare anterioară.",
  },
  MANUAL_CORRECTION: {
    label: "Corectură manuală (nu provine din sursa oficială)",
    official: false,
    explanation:
      "Textul a fost corectat manual de echipa noastră pornind de la textul sursei. Corecturile sunt înregistrate, dar textul nu mai este identic cu cel furnizat de sursă.",
  },
  SOURCE_CURRENT_TEXT: {
    label: "Text furnizat de sursă",
    official: false,
    explanation: "Sursa nu precizează ce formă a textului furnizează (publicare inițială, republicare sau formă consolidată).",
  },
};

export function kindNeedsNotice(kind: VersionKind): boolean {
  return kind !== "ORIGINAL" && kind !== "REPUBLICATION";
}

/** Validation issues, rephrased for readers. Unknown codes fall back to a generic sentence. */
const ISSUE_TEXT: Record<string, string> = {
  META_TITLE_MISSING: "Titlul actului lipsește din datele sursei.",
  META_TYPE_MISSING: "Tipul actului nu a putut fi stabilit.",
  META_NUMBER_MISSING: "Numărul actului lipsește.",
  META_ACT_DATE_UNPARSED: "Data adoptării nu a putut fi identificată în text.",
  META_PUBLICATION_UNPARSED: "Referința la Monitorul Oficial nu a putut fi identificată în text.",
  META_AUTHORITY_MISSING: "Emitentul actului lipsește din datele sursei.",
  SOURCE_NUMBER_MISMATCH: "Numărul indicat de sursă diferă de cel din titlul actului.",
  SOURCE_TYPE_MISMATCH: "Tipul indicat de sursă diferă de cel din titlul actului.",
  SOURCE_PUBLICATION_MISMATCH: "Publicarea indicată de sursă diferă de cea din titlul actului.",
  SOURCE_ENCODING_LOSS: "Sursa a pierdut unele diacritice (ș, ț înlocuite cu „?”).",
  SOURCE_ENCODING_LOSS_TITLE: "Titlul furnizat de sursă are diacritice pierdute.",
  DATE_EFFECTIVE_UNPARSED: "Data de aplicare indicată de sursă nu are un format recunoscut.",
  DATE_IMPLAUSIBLE: "O dată din metadate este neplauzibilă.",
  DATE_PUBLISHED_BEFORE_ADOPTED: "Data publicării este anterioară datei adoptării.",
  DATE_EFFECTIVE_BEFORE_PUBLISHED: "Data de aplicare este anterioară publicării (posibil, dar rar).",
  CONTENT_EMPTY: "Textul primit de la sursă este gol.",
  CONTENT_IN_OTHER_RECORD: "Sursa conține doar antetul; textul este publicat la actul indicat în antet.",
  CONTENT_STUB: "Sursa conține doar antetul actului, fără articole. Textul poate fi publicat ca document separat.",
  STRUCTURE_NO_ARTICLES: "Nu au fost identificate articole într-un text lung.",
  STRUCTURE_UNATTRIBUTED_ARTICLES: "Unele titluri de articol nu au putut fi atribuite unui articol.",
  STRUCTURE_DUPLICATE_ARTICLE: "Textul sursei conține articole cu același număr. Repetițiile sunt păstrate și marcate.",
  STRUCTURE_ARTICLE_ORDER: "Numerotarea articolelor nu este crescătoare.",
  STRUCTURE_ARTICLE_GAP: "Numerotarea articolelor are goluri.",
  STRUCTURE_FIRST_ARTICLE: "Primul articol identificat nu este articolul 1.",
  STRUCTURE_UNIC_WITH_OTHERS: "Textul are un „Articol unic” alături de alte articole.",
  STRUCTURE_PARAGRAPH_NUMBERING: "Numerotarea alineatelor este neregulată.",
  STRUCTURE_EMPTY_ARTICLE: "Unele articole nu au conținut.",
  PARSE_RECORD_FAILED: "Înregistrarea sursei nu a putut fi citită complet.",
  INGEST_FAILED: "Importul textului nu s-a încheiat corect.",
};

export function issueText(ruleCode: string): string {
  return ISSUE_TEXT[ruleCode] ?? "Verificările automate au semnalat o problemă care necesită analiză.";
}

export const SEVERITY_LABEL: Record<string, string> = {
  ERROR: "Eroare",
  WARNING: "Avertisment",
  INFO: "Informare",
};

/** A compact reference such as "Lege nr. 53/2003" or "Cod (2003)". */
export function actReference(a: { actType: string; actNumber: string | null; actYear: number | null }): string {
  const type = actTypeLabel(a.actType);
  if (a.actNumber && a.actYear) return `${type} nr. ${a.actNumber}/${a.actYear}`;
  if (a.actNumber) return `${type} nr. ${a.actNumber}`;
  if (a.actYear) return `${type} din ${a.actYear}`;
  return type;
}

const SHORT_NAME_RE = /^((?:[A-ZĂÂÎȘȚŞŢ]+[\s-]+)*[A-ZĂÂÎȘȚŞŢ]{2,})(?=\s|$)/u;

/**
 * Display name for codes, derived from the leading upper-case words of the
 * source title ("CODUL DE PROCEDURĂ CIVILĂ din ..." → "Codul de procedură civilă").
 * Returns null when the title does not start that way.
 */
export function codeShortName(title: string): string | null {
  const m = SHORT_NAME_RE.exec(title.trim());
  if (!m?.[1] || m[1].length < 5) return null;
  const lower = m[1].toLocaleLowerCase("ro-RO");
  return lower.charAt(0).toLocaleUpperCase("ro-RO") + lower.slice(1);
}

export const WATCH_KIND_LABEL: Record<WatchRelationKind, string> = {
  AMENDS: "Modifică",
  REPEALS: "Abrogă",
  IMPLEMENTS: "Aplicare / normă de aplicare",
  INTERPRETS: "Interpretare (CCR / ÎCCJ)",
  CORRECTS: "Rectificare",
  REPUBLISHES: "Republicare",
  MENTIONS: "Doar menționat",
};

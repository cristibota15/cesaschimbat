// Search-facing wording: page titles, descriptions and schema.org data, phrased the way people search
// ("art 456 cod fiscal", "norme art 28 cod fiscal", "codul fiscal 2026 actualizat").
import { shortAct } from "@/components/code/UnitView";
import { formatDate, plural } from "./format";
import { SITE_URL } from "./site";
import type { CodeArticleResponse, CodeChange, CodeSummary, CodeUnit } from "./types";

const MONTHS_SHORT = ["ian.", "feb.", "mar.", "apr.", "mai", "iun.", "iul.", "aug.", "sept.", "oct.", "nov.", "dec."];

/** "2026-12-11" → "dec. 2026". */
export function monthYear(date: string | null | undefined): string {
  if (!date) return "";
  const [y, m] = date.split("-");
  const i = Number(m) - 1;
  return y && i >= 0 && i < 12 ? `${MONTHS_SHORT[i]} ${y}` : "";
}

export function yearOf(date: string | null | undefined): string {
  return date?.slice(0, 4) ?? "";
}

/** Short code name as searched: "Codul fiscal", "Normele Codului fiscal", "Codul de procedură fiscală". */
export function codeShortName(code: Pick<CodeSummary, "key" | "commonName">): string {
  return code.key === "normele-codului-fiscal" ? "Normele Codului fiscal" : code.commonName;
}

/** "Normele…" is plural feminine; the codes are singular masculine. */
function updatedWord(code: Pick<CodeSummary, "key">): string {
  return code.key === "normele-codului-fiscal" ? "actualizate" : "actualizat";
}

/** "Articolul 456" → "Art. 456", "Punctul 31" → "Pct. 31"; annexes keep their label. */
export function shortLabel(label: string): string {
  return label.replace(/^Articolul\s+/, "Art. ").replace(/^Punctul\s+/, "Pct. ");
}

/** "Titlul II Impozitul pe profit" → "Titlul II". */
function titleNumber(division: string | undefined): string {
  const m = division ? /^(Titlul\s+[IVXLC]+(?:\^\d+)?)/.exec(division) : null;
  return m?.[1] ?? "";
}

/** Absolute URL for schema.org and canonical-style references. */
export function absoluteUrl(path: string): string {
  return `${SITE_URL}${path}`;
}

/** Never a date after today: an amendment may apply from a future date, but the page changed when we published it. */
export function notAfterToday(date: string | null | undefined): string | undefined {
  if (!date) return undefined;
  const today = new Date().toISOString().slice(0, 10);
  return date > today ? today : date;
}

// Code pages

export function codeTitle(code: CodeSummary): string {
  const year = yearOf(code.asOf);
  return `${codeShortName(code)}${year ? ` ${year}` : ""} ${updatedWord(code)} – ${code.citation.replace("Hotărârea Guvernului", "HG")}`;
}

export function codeHeading(code: CodeSummary): string {
  const year = yearOf(code.asOf);
  return `${code.commonName}${year ? ` ${year}` : ""}, ${updatedWord(code)}`;
}

export function codeDescription(code: CodeSummary): string {
  return (
    `${code.commonName} (${code.citation}) ${updatedWord(code)}, forma consolidată la ${formatDate(code.asOf)}: ` +
    `${plural(code.articleCount ?? 0, "articol", "articole")}, cu textul vechi și cel nou pentru ${plural(code.changeCount ?? 0, "prevedere modificată", "prevederi modificate")}.`
  );
}


export function codeChangesTitle(code: CodeSummary, page: number): string {
  const year = yearOf(code.asOf);
  return `Modificări ${codeShortName(code)}${year ? ` ${year}` : ""} – ultimele schimbări, versiune veche vs nouă${page > 1 ? ` (pagina ${page})` : ""}`;
}

export function codeChangesDescription(code: CodeSummary, total: number): string {
  return `Toate modificările din ${code.commonName} (${code.citation}), cele mai noi primele: ${plural(total, "prevedere", "prevederi")}, fiecare cu textul vechi, textul nou, data de la care se aplică și actul care a făcut schimbarea.`;
}

// Article pages

type Article = CodeArticleResponse["article"];

export function articleTitle(code: CodeSummary, article: Article): string {
  const label = shortLabel(article.label);
  const updated = monthYear(code.asOf);
  if (code.key === "normele-codului-fiscal") {
    // Norme points are numbered again in every Titlu, so the Titlu is part of the name when there is no article reference.
    const ref = /^Aplicarea\s+(art\.\s.+?)\s+din\s+Codul fiscal$/u.exec(article.title)?.[1];
    if (ref) return `Norme ${ref} Cod fiscal – ${label.toLowerCase()} (HG 1/2016)`;
    const titlu = titleNumber(article.divisions[0]);
    return `${label} Normele Codului fiscal${titlu ? `, ${titlu}` : ""}${article.title ? ` – ${article.title}` : ""} (HG 1/2016)`;
  }
  return `${label} ${code.commonName}${article.title ? ` – ${article.title}` : ""}${updated ? ` (actualizat ${updated})` : ""}`;
}

/** Plain text of a provision tree, in reading order. */
function unitText(u: CodeUnit): string {
  return [u.label, u.text, ...u.children.map(unitText)].filter(Boolean).join(" ");
}

function clip(text: string, max: number): string {
  const t = text.replace(/\s+/g, " ").trim();
  if (t.length <= max) return t;
  const cut = t.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max - 20))}…`;
}

const OP_WORD: Record<CodeChange["op"], string> = { MODIFIED: "modificat", INSERTED: "introdus", REPEALED: "abrogat", OTHER: "schimbat" };

export function articleDescription(r: CodeArticleResponse): string {
  const latest = [...r.changes].sort((a, b) => b.effectiveDate.localeCompare(a.effectiveDate))[0];
  if (latest) {
    const by = latest.byAct ? `, prin ${shortAct(latest.byAct.heading)}` : "";
    return clip(
      `Ultima modificare: ${latest.label} ${OP_WORD[latest.op]} de la ${formatDate(latest.effectiveDate)}${by}. ` +
        `${plural(r.changes.length, "prevedere modificată", "prevederi modificate")}, cu textul vechi și cel nou. Forma consolidată la ${formatDate(r.code.asOf)}.`,
      300,
    );
  }
  // Unchanged since 2015: the opening words of the text itself, minus the heading already in the title.
  // The root unit carries the article's own label and heading; start from its contents.
  const root = r.article.body;
  const body = [root.text, ...root.children.map(unitText)]
    .filter(Boolean)
    .join(" ")
    .replace(r.article.title, "")
    .trim();
  return clip(`${shortLabel(r.article.label)} din ${r.code.commonName}, nemodificat din 2015: ${body}`, 160);
}

// schema.org

/** Serialised JSON-LD, safe to place in a <script> element. */
export function jsonLdString(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export function codeLegislationLd(code: CodeSummary, path: string) {
  return {
    "@context": "https://schema.org",
    "@type": "Legislation",
    name: code.commonName,
    legislationIdentifier: code.citation,
    legislationJurisdiction: "RO",
    inLanguage: "ro",
    url: absoluteUrl(path),
    ...(code.asOf ? { dateModified: code.asOf } : {}),
    ...(code.sourceUrl ? { isBasedOn: code.sourceUrl } : {}),
  };
}

export function articleLegislationLd(code: CodeSummary, article: Article, path: string, codeUrlPath: string) {
  return {
    "@context": "https://schema.org",
    "@type": "Legislation",
    name: `${article.label}${article.title ? ` – ${article.title}` : ""}, ${code.commonName}`,
    legislationJurisdiction: "RO",
    inLanguage: "ro",
    url: absoluteUrl(path),
    ...(notAfterToday(article.lastChangedAt) ? { dateModified: notAfterToday(article.lastChangedAt) } : {}),
    isPartOf: { "@type": "Legislation", name: code.commonName, legislationIdentifier: code.citation, url: absoluteUrl(codeUrlPath) },
  };
}

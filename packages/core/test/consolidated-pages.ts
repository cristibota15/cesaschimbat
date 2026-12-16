/*
 * SYNTHETIC consolidated-form pages for tests.
 * Pages in the shape legislatie.just.ro serves for "Forma consolidată"
 * (DetaliiDocument/<id>): units as S_<KIND> spans with _TTL, _DEN and _BDY
 * parts, change notes as blue S_PAR spans, the history box #istoric_fa.
 * Trimmed by hand from the Codul fiscal page; the markup quirks kept on
 * purpose (self-closing spans, notes inside bodies) are the ones the
 * parser has to survive.
 */

export const unit = (kind: string, label: string, body: string, den = "") =>
  `<span class="S_${kind}" id="x"><span class="S_${kind}_TTL">${label}<!----></span>` +
  (den ? `<span class="S_${kind}_DEN">${den}</span>` : "") +
  ` <span class="S_${kind}_BDY">${body}</span><span class="S_${kind}_SHORT" style="display: none"> ... </span></span>`;

export const note = (text: string) => `<span class="S_PAR" style="display: block; color:blue;">\n\t\t\t(${text}\n\t\t\t)\n\t</span>`;

export const OUG_52 =
  "la 11-12-2026, Alineatul (6) din Articolul 331 , Capitolul XIV , Titlul VII a fost modificat de Punctul 3, Articolul I din ORDONANȚA DE URGENȚĂ nr. 52 din 11 decembrie 2026, publicată în MONITORUL OFICIAL nr. 1019 din 11 decembrie 2026";
export const LEGEA_296 =
  "la 24-12-2020, Litera l) din Alineatul (2) , Articolul 331 a fost completată de Punctul 9, Articolul I din LEGEA nr. 296 din 18 decembrie 2020, publicată în MONITORUL OFICIAL nr. 1269 din 21 decembrie 2020";
export const OLD_NOTE =
  "la 01-01-2016, Alineatul (2) din Articolul 331 a fost modificat de Articolul 2 din LEGEA nr. 100 din 5 mai 2015, publicată în MONITORUL OFICIAL nr. 300 din 6 mai 2015";

/** `history` entries: "DD.MM.YYYY" for the page itself, "DD.MM.YYYY:<documentId>" for a linked earlier one. */
export function page(body: string, history: string[] = ["11.12.2026", "25.10.2026:315385"], documentId = "316786"): string {
  const links = history
    .map((h) => {
      const [date, id] = h.split(":");
      return id ? `<a style='color:#428BCA' href='~/../../../Public/DetaliiDocument/${id}'>${date}</a><br/>` : `<a style='color:red'>${date}</a><br/>`;
    })
    .join("&nbsp;");
  return `<!DOCTYPE html><html><body>
<input type="hidden" id="id_act" name="id_act" value="${documentId}" />
<div id="istoric_fa" class="nav_content expanded">${links}</div>
<div id="div_Formaconsolidata" class="content_forma_act">
<span class="S_DEN">CODUL FISCAL din 8 septembrie 2015</span><span class="S_HDR">(Legea nr. 227/2015)</span>
<span class="S_PUB"><span class="S_PUB_TTL">Publicat în </span><span class="S_PUB_BDY">MONITORUL OFICIAL nr. 688 din 10 septembrie 2015</span></span>
<span id="fisaact"><span id='actiuni_suferite'/><br/></span>
${body}
</div></body></html>`;
}

export const ART_331_NOW = unit(
  "TTL",
  "Titlul VII",
  unit(
    "CAP",
    "Capitolul XIV",
    unit(
      "ART",
      "Articolul 331",
      `<span class="S_PAR">Măsuri de simplificare</span>` +
        unit("ALN", "(1)", "Furnizorii aplică taxarea inversă.") +
        unit(
          "ALN",
          "(2)",
          "Se aplică pentru:" + unit("LIT", "a)", "livrarea de deșeuri;") + unit("LIT", "l)", "livrarea de energie;" + note(LEGEA_296)),
        ) +
        unit("ALN", "(6)", "Prevederile alin. (2) se aplică până la data de 31 decembrie 2030 inclusiv." + note(OUG_52)),
    ),
    "Dispoziții comune",
  ),
  "Taxa pe valoarea adăugată",
);

/** Article 331 as the 25.10.2026 consolidation had it, before OUG 52/2026. */
export const ART_331_BEFORE = ART_331_NOW.replace("31 decembrie 2030", "31 decembrie 2026").replace(note(OUG_52), "");

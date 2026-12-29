import { describe, expect, it } from "vitest";
import { actLinks, namedActs, textLinks, titleLinks } from "../../src/days/links.js";
import { findLastPage } from "../../src/days/daily-acts.js";
import { readFixture } from "../helpers.js";

type Self = Parameters<typeof titleLinks>[1];
const self = (actType: Self["actType"], actNumber: string | null = "999", actYear: number | null = 2026): Self => ({ actType, actNumber, actYear });
const show = (links: ReturnType<typeof titleLinks>) => links.map((l) => `${l.kind} ${l.commonName ?? l.name}`);

// Titles from legislatie.just.ro (production, December 2026) unless marked synthetic.
describe("titleLinks", () => {
  it.each<[string, Self["actType"], string[]]>([
    [
      "LEGE nr. 242 din 23 decembrie 2026 pentru modificarea și completarea art. 224 din Legea nr. 95/2006 privind reforma în domeniul sănătății, precum și pentru modificarea și completarea Legii nr. 227/2015 privind Codul fiscal",
      "LEGE",
      ["AMENDS Legea nr. 95/2006", "AMENDS Codul fiscal"],
    ],
    [
      "HOTĂRÂRE nr. 184 din 26 martie 2026 pentru modificarea și completarea titlului VIII \"Accize și alte taxe speciale\" din Normele metodologice de aplicare a Legii nr. 227/2015 privind Codul fiscal , aprobate prin Hotărârea Guvernului nr. 1/2016",
      "HOTARARE_GUVERN",
      ["AMENDS Normele Codului fiscal"],
    ],
    [
      "LEGE nr. 136 din 13 iulie 2026 privind aprobarea Ordonanței Guvernului nr. 11/2021 pentru modificarea și completarea Legii nr. 207/2015 privind Codul de procedură fiscală și reglementarea unor măsuri fiscale",
      "LEGE",
      ["APPROVES Ordonanța Guvernului nr. 11/2021"],
    ],
    [
      "ORDIN nr. 1.163 din 29 septembrie 2026 pentru aprobarea Procedurii de atragere a răspunderii solidare reglementată de dispozițiile art. 25 și 26 din Legea nr. 207/2015 privind Codul de procedură fiscală",
      "ORDIN",
      ["IMPLEMENTS Codul de procedură fiscală"],
    ],
    [
      "DECIZIA nr. 26 din 9 februarie 2026 referitoare la aplicarea prevederilor art. 430 din Codul de procedură civilă , art. 169 alin. (1) lit. d) și e) din Legea nr. 85/2014 privind procedurile de prevenire a insolvenței și de insolvență",
      "DECIZIE",
      ["INTERPRETS Codul de procedură civilă", "INTERPRETS Legea insolvenței"],
    ],
    ["DECRET nr. 841 din 11 noiembrie 2026 privind promulgarea Legii pentru modificarea art. 8 alin. (5) din Legea nr. 227/2015 privind Codul fiscal", "DECRET", []],
    // Synthetic: penal acts and forms not in the fiscal data.
    [
      "LEGE nr. 9 din 3 martie 2026 pentru modificarea și completarea Legii nr. 286/2009 privind Codul penal, precum și a Legii nr. 135/2010 privind Codul de procedură penală",
      "LEGE",
      ["AMENDS Codul penal", "AMENDS Codul de procedură penală"],
    ],
    ["LEGE nr. 9 din 3 martie 2026 pentru modificarea art. 335 din Codul penal", "LEGE", ["AMENDS Codul penal"]],
    ["ORDIN nr. 9 din 3 martie 2026 pentru abrogarea Ordinului ministrului sănătății nr. 1.301/2007", "ORDIN", ["REPEALS Ordinul ministrului sănătății nr. 1.301/2007"]],
    ["RECTIFICARE nr. 9 din 2 martie 2026 referitoare la Ordinul ministrului muncii nr. 55/2025", "RECTIFICARE", ["CORRECTS Ordinul ministrului muncii nr. 55/2025"]],
  ])("%s", (title, type, expected) => {
    expect(show(titleLinks(title, self(type)))).toEqual(expected);
  });

  it("reads joint orders and what an act is about", () => {
    const [ref] = namedActs("Ordinului președintelui Agenției Naționale de Administrare Fiscală și al președintelui Autorității Vamale Române nr. 419/1.207/2025 privind stabilirea activității de monitorizare");
    expect(ref).toMatchObject({ actType: "ORDIN", number: "419/1207", year: 2025, subject: "stabilirea activității de monitorizare" });
    expect(namedActs("Codul penal din 1969")).toEqual([]);
  });
});

describe("textLinks", () => {
  const acts = (JSON.parse(readFixture("just-ro/2026-12-15/amending-excerpts.json")) as { acts: Record<string, { text: string }> }).acts;

  it("lists the provisions an emergency ordinance changes, with the new text", () => {
    const [link] = textLinks(acts["oug-52-2026"]!.text, self("ORDONANTA_URGENTA", "52"));
    expect(link).toMatchObject({ kind: "AMENDS", commonName: "Codul fiscal" });
    expect(link!.changes[0]).toMatchObject({ op: "MODIFY", label: "art. 331 alin. (6)" });
    expect(link!.changes[0]!.newText).toContain("31 decembrie 2030");
  });

  it("repeal clauses: whole acts are repealed, single provisions amend (synthetic)", () => {
    const text =
      "Articol unic La data intrării în vigoare a prezentului ordin se abrogă Ordinul ministrului sănătății nr. 12/2011 pentru aprobarea normelor, publicat în Monitorul Oficial al României, Partea I, nr. 8 din 4 ianuarie 2011, și art. 5 din Hotărârea Guvernului nr. 77/2020.";
    expect(show(textLinks(text, self("ORDIN")))).toEqual(["REPEALS Ordinul ministrului sănătății nr. 12/2011", "AMENDS Hotărârea Guvernului nr. 77/2020"]);
  });

  it("omnibus ordinances with articles 1, 2, 3… (shortened from OUG nr. 54/2026)", () => {
    const text = [
      "Articolul 1 Prezenta ordonanță de urgență reglementează unele măsuri potrivit Legii nr. 500/2002.",
      "Articolul 2 Ordonanța de urgență a Guvernului nr. 8/2009 privind acordarea voucherelor de vacanță, publicată în Monitorul Oficial al României, Partea I, nr. 110 din 24 februarie 2009, se modifică după cum urmează: 1. La articolul 1, alineatul (2) se modifică și va avea următorul cuprins: (2) Text nou. ... 2. Articolul 3 se modifică și va avea următorul cuprins: Articolul 3 Alt text, potrivit Legii nr. 1/2000. ...",
      "Articolul 3 Alineatul (6) al articolului 248 din Legea învățământului preuniversitar nr. 198/2023 , cu modificările ulterioare, se modifică și va avea următorul cuprins: (6) Examenul se organizează anual.",
      "Articolul 4 Articolul VII din Ordonanța de urgență a Guvernului nr. 84/2025 se modifică și va avea următorul cuprins: Articolul VII Se suspendă plata.",
      "Articolul 5 Aplicarea prevederilor art. 210 din Ordonanța de urgență a Guvernului nr. 57/2019 privind Codul administrativ se suspendă până la data de 1 ianuarie 2028.",
      "Articolul 6 Ministerul Finanțelor aplică prevederile Legii nr. 227/2015.",
    ].join(" ");
    expect(textLinks(text, self("ORDONANTA_URGENTA", "54")).map((l) => [l.commonName ?? l.name, l.changes.map((c) => c.label)])).toEqual([
      ["Ordonanța de urgență a Guvernului nr. 8/2009", ["art. 1 alin. (2)", "art. 3"]],
      ["Legea învățământului preuniversitar nr. 198/2023", ["art. 248 alin. (6)"]],
      ["Ordonanța de urgență a Guvernului nr. 84/2025", ["art. VII"]],
      ["Codul administrativ", []],
    ]);
  });

  it("joins what the title and the text say about the same act", () => {
    const links = actLinks({ ...self("LEGE", "213"), title: "LEGE nr. 213 din 12 noiembrie 2026 pentru modificarea art. 8 alin. (5) din Legea nr. 227/2015 privind Codul fiscal", text: acts["legea-213-2026"]!.text });
    expect(links).toHaveLength(1);
    expect(links[0]).toMatchObject({ kind: "AMENDS", foundIn: "title" });
    expect(links[0]!.changes).toHaveLength(1);
  });
});

describe("findLastPage", () => {
  it.each([
    [743, 1],
    [743, 740],
    [743, 743],
    [743, 760],
    [1, 1],
    [1, 50],
    [0, 1],
    [0, 9],
  ])("finds %i starting from %i", async (last, start) => {
    let calls = 0;
    const found = await findLastPage(async (p) => {
      calls++;
      return p <= last;
    }, start);
    expect(found).toBe(last);
    expect(calls).toBeLessThan(24);
  });
});

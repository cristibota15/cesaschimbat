import type { CodeMenuGroup } from "@/components/CodesMenu";
import { apiFetch } from "./api";
import type { CodeSummary } from "./types";

const MENUS = ["Coduri", "Proceduri", "Norme"];

const FISCAL: CodeSummary[] = [
  { key: "codul-fiscal", commonName: "Codul fiscal", group: "Coduri", citation: "Legea nr. 227/2015", asOf: null },
  { key: "normele-codului-fiscal", commonName: "Normele", group: "Norme", citation: "Hotărârea Guvernului nr. 1/2016", asOf: null },
  { key: "codul-de-procedura-fiscala", commonName: "Codul de procedură fiscală", group: "Proceduri", citation: "Legea nr. 207/2015", asOf: null },
];

/** One menu each for codes, codes of procedure and norms, as the API lists them; the three fiscal ones when it cannot be reached. */
export async function codeMenuGroups(): Promise<CodeMenuGroup[]> {
  const r = await apiFetch<{ items: CodeSummary[] }>("/v1/codes", { revalidate: 300 }).catch(() => null);
  const items = r?.ok && r.data.items.length ? r.data.items : FISCAL;
  const groups = new Map<string, CodeMenuGroup>();
  for (const c of items) {
    const name = c.group ?? "Coduri";
    const g = groups.get(name) ?? { name, codes: [] };
    g.codes.push({ key: c.key, label: c.key === "normele-codului-fiscal" ? "Normele Codului fiscal" : c.commonName, citation: c.citation.replace("Hotărârea Guvernului", "HG") });
    groups.set(name, g);
  }
  return [...groups.values()].sort((a, b) => MENUS.indexOf(a.name) - MENUS.indexOf(b.name));
}

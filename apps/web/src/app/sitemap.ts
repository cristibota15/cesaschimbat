import type { MetadataRoute } from "next";
import { apiFetch } from "@/lib/api";
import { notAfterToday } from "@/lib/seo";
import { SITE_URL } from "@/lib/site";
import type { CodeDetail, CodeSummary, DaysResponse, ListResponse } from "@/lib/types";
import { actPath, codeArticlePath, codeChangesPath, codePath, dayPath } from "@/lib/urls";

export const revalidate = 3600;

const STATIC_PAGES = ["/", "/zile", "/ultimele-modificari", "/modificari", "/acte", "/categorii", "/surse", "/despre"];

/**
 * The fiscal codes (index, changes and every article: the pages people search for), the main pages and
 * the indexable (verified) acts. lastModified is only given where we know when the text changed: a
 * verification run is not a change, and a wrong date teaches Google to ignore it. API failures leave
 * entries out instead of failing the sitemap (the build may run without an API).
 */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const out: MetadataRoute.Sitemap = STATIC_PAGES.map((p) => ({ url: `${SITE_URL}${p === "/" ? "" : p}` }));

  const days = await apiFetch<DaysResponse>("/v1/days?limit=60", { revalidate: 3600 }).catch(() => null);
  for (const d of days?.ok ? days.data.items : []) out.push({ url: `${SITE_URL}${dayPath(d.date)}` });

  const codes = await apiFetch<{ items: CodeSummary[] }>("/v1/codes", { revalidate: 3600 }).catch(() => null);
  for (const summary of codes?.ok ? codes.data.items : []) {
    if (!summary.asOf) continue;
    const r = await apiFetch<CodeDetail>(`/v1/codes/${encodeURIComponent(summary.key)}`, { revalidate: 3600 }).catch(() => null);
    if (!r?.ok) continue;
    const code = r.data;
    const lastChange = code.articles.reduce<string | null>((max, a) => (a.lastChangedAt && (!max || a.lastChangedAt > max) ? a.lastChangedAt : max), null);
    out.push({ url: `${SITE_URL}${codePath(code.key)}`, lastModified: notAfterToday(code.asOf) });
    out.push({ url: `${SITE_URL}${codeChangesPath(code.key)}`, lastModified: notAfterToday(lastChange) });
    for (const a of code.articles) {
      out.push({ url: `${SITE_URL}${codeArticlePath(code.key, a.key)}`, lastModified: notAfterToday(a.lastChangedAt) });
    }
  }

  for (let page = 1; page <= 50; page++) {
    const r = await apiFetch<ListResponse>(`/v1/acts?page=${page}&pageSize=100&sort=added`, { revalidate: 3600 }).catch(() => null);
    if (!r?.ok) break;
    for (const a of r.data.items) if (a.isIndexable) out.push({ url: `${SITE_URL}${actPath(a.slug)}` });
    if (r.data.items.length < 100) break;
  }
  return out;
}

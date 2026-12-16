import type { MetadataRoute } from "next";
import { apiFetch } from "@/lib/api";
import { SITE_URL } from "@/lib/site";
import type { ListResponse } from "@/lib/types";
import { actPath } from "@/lib/urls";

export const revalidate = 3600;

/** Indexable (verified) acts only; at most 5,000 entries for now. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const out: MetadataRoute.Sitemap = [{ url: SITE_URL }, { url: `${SITE_URL}/acte` }, { url: `${SITE_URL}/surse` }];
  for (let page = 1; page <= 50; page++) {
    const r = await apiFetch<ListResponse>(`/v1/acts?page=${page}&pageSize=100&sort=added`, { revalidate: 3600 }).catch(() => null);
    if (!r?.ok) break;
    for (const a of r.data.items) if (a.isIndexable) out.push({ url: `${SITE_URL}${actPath(a.slug)}`, lastModified: a.lastVerifiedAt ?? undefined });
    if (r.data.items.length < 100) break;
  }
  return out;
}

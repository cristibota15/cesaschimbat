import { notFound, redirect } from "next/navigation";
import { getDocument } from "@/lib/api";
import { pageOfArticle, paginate, toReaderBlocks } from "@/lib/document";
import { actPagePath, articleFragment, decodeParam, firstParam, versionPath } from "@/lib/urls";

type P = { params: Promise<{ slug: string; key: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** Sends the reader to the page of a long act that holds an article. */
export default async function Page({ params, searchParams }: P) {
  const p = await params;
  const slug = decodeParam(p.slug);
  const key = decodeParam(p.key);
  const v = Number.parseInt(firstParam((await searchParams)["versiune"]) ?? "", 10);
  const version = Number.isInteger(v) && v >= 1 ? v : undefined;
  const doc = await getDocument(slug, version);
  const blocks = toReaderBlocks(doc.blocks);
  const pages = paginate(blocks);
  const page = pageOfArticle(blocks, pages, key);
  if (page === null) notFound();
  const base = version && !doc.version.isCurrent ? versionPath(slug, version, page) : actPagePath(slug, page);
  redirect(`${base}${articleFragment(key)}`);
}

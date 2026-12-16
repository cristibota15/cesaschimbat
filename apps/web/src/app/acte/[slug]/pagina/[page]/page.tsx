import { notFound, permanentRedirect } from "next/navigation";
import { actPath, decodeParam } from "@/lib/urls";
import { ActPage, actMetadata } from "../../ActPage";

type P = { params: Promise<{ slug: string; page: string }> };

function pageNumber(raw: string): number {
  if (!/^\d{1,4}$/.test(raw)) notFound();
  return Number(raw);
}

export async function generateMetadata({ params }: P) {
  const p = await params;
  return actMetadata(decodeParam(p.slug), pageNumber(p.page));
}

export default async function Page({ params }: P) {
  const p = await params;
  const slug = decodeParam(p.slug);
  const n = pageNumber(p.page);
  if (n <= 1) permanentRedirect(actPath(slug));
  return <ActPage slug={slug} page={n} />;
}

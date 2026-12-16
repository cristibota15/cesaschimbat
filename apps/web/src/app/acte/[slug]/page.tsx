import { decodeParam } from "@/lib/urls";
import { ActPage, actMetadata } from "./ActPage";

type P = { params: Promise<{ slug: string }> };

export async function generateMetadata({ params }: P) {
  return actMetadata(decodeParam((await params).slug));
}

export default async function Page({ params }: P) {
  return <ActPage slug={decodeParam((await params).slug)} page={1} />;
}

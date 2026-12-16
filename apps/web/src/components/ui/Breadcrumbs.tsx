import Link from "next/link";
import { JsonLd } from "@/components/JsonLd";
import { absoluteUrl } from "@/lib/seo";

type Item = { href?: string; label: string };

/** BreadcrumbList for search results: every item but the current page needs a URL, else none is emitted. */
function breadcrumbLd(items: Item[]) {
  const linked = items.slice(0, -1);
  if (items.length < 2 || linked.some((it) => !it.href)) return null;
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((it, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: it.label,
      ...(it.href && i < items.length - 1 ? { item: absoluteUrl(it.href) } : {}),
    })),
  };
}

export function Breadcrumbs({ items }: { items: Item[] }) {
  const ld = breadcrumbLd(items);
  return (
    <nav className="breadcrumbs" aria-label="Poziția în site">
      <ol>
        {items.map((it, i) => (
          <li key={i}>{it.href && i < items.length - 1 ? <Link href={it.href}>{it.label}</Link> : <span aria-current={i === items.length - 1 ? "page" : undefined}>{it.label}</span>}</li>
        ))}
      </ol>
      {ld ? <JsonLd data={ld} /> : null}
    </nav>
  );
}

import { jsonLdString } from "@/lib/seo";

/** schema.org data for search engines; renders nothing visible. */
export function JsonLd({ data }: { data: unknown }) {
  // A <script> body is raw text: as a React text child the JSON's quotes would be entity-escaped and break it.
  // This is our own JSON.stringify output with "<" escaped (jsonLdString), so it cannot close the element.
  // eslint-disable-next-line no-restricted-syntax
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdString(data) }} />;
}

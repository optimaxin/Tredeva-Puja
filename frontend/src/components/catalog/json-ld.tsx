import { jsonLdString } from "@/lib/catalog/jsonld";

/** One JSON-LD block. Renders nothing for null. */
export function JsonLd({ data }: { data: unknown }) {
  if (!data) return null;
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: jsonLdString(data) }}
    />
  );
}

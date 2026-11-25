import type { MetadataRoute } from "next";
import { locales } from "@/i18n/locales";
import { getAppUrl } from "@/lib/site";

// Private / not-yet-public areas. Pages also carry a noindex meta tag.
const privatePaths = ["admin", "pandit", "temple-portal", "account"];

export default function robots(): MetadataRoute.Robots {
  const base = getAppUrl().origin;
  return {
    rules: [
      {
        userAgent: "*",
        // The generated OpenGraph cards live under /api/og; the longer rule wins over the /api/ disallow.
        allow: ["/", "/api/og/"],
        disallow: [
          "/api/",
          ...locales.flatMap((l) => privatePaths.map((p) => `/${l}/${p}`)),
        ],
      },
    ],
    sitemap: `${base}/sitemap.xml`,
    host: base,
  };
}

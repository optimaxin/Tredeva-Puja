import type { MetadataRoute } from "next";
import { alternateLanguages, locales } from "@/i18n/locales";
import { indexablePaths } from "@/lib/indexable";
import { getAppUrl } from "@/lib/site";

// Only public, indexable pages, from the same source as each page's robots metadata
// (src/lib/indexable.ts). Launching-soon pages (/pujas, /temples) are noindex, so not listed.
export default function sitemap(): MetadataRoute.Sitemap {
  const base = getAppUrl().origin;
  return indexablePaths().flatMap((path) => {
    const langs = alternateLanguages(path);
    const languages = Object.fromEntries(
      Object.entries(langs).map(([l, p]) => [l, `${base}${p}`]),
    );
    return locales.map((locale) => ({
      url: `${base}${langs[locale]}`,
      lastModified: new Date(),
      changeFrequency: "weekly" as const,
      priority: path === "/" ? 1 : 0.7,
      alternates: { languages },
    }));
  });
}

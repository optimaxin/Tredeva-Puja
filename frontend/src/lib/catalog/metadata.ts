import type { Metadata } from "next";
import type { Locale } from "@/i18n/locales";
import { SHOW_SAMPLE_CONTENT } from "@/lib/sample-content";
import { localeAlternates, noIndex } from "@/lib/seo";
import { SITE_NAME } from "@/lib/site";

/**
 * Metadata for a real catalog page: canonical + hreflang, OpenGraph (puja image when there is one; otherwise
 * the layout's default card applies). Sample/staging builds (SHOW_SAMPLE_CONTENT) stay noindex.
 */
export function catalogMetadata(args: {
  locale: Locale;
  /** Locale-free path, e.g. "/pujas/ganesh-puja". */
  path: string;
  title: string;
  description: string;
  imageUrl?: string | null;
}): Metadata {
  const { locale, path, title, description, imageUrl } = args;
  return {
    title,
    description,
    ...(SHOW_SAMPLE_CONTENT
      ? { robots: noIndex }
      : { alternates: localeAlternates(locale, path) }),
    openGraph: {
      title,
      description,
      type: "website",
      siteName: SITE_NAME,
      locale: locale === "hi" ? "hi_IN" : "en_IN",
      url: `/${locale}${path === "/" ? "" : path}`,
      ...(imageUrl ? { images: [{ url: imageUrl }] } : {}),
    },
  };
}

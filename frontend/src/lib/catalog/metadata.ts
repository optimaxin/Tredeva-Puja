import type { Metadata } from "next";
import type { Locale } from "@/i18n/locales";
import { localeAlternates } from "@/lib/seo";
import { SITE_NAME } from "@/lib/site";

/**
 * Metadata for a real catalog page: canonical + hreflang, OpenGraph (puja image when there is one; otherwise
 * the layout's default card applies).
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
    alternates: localeAlternates(locale, path),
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

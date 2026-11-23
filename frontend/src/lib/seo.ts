import type { Metadata } from "next";
import { alternateLanguages, type Locale } from "@/i18n/locales";

/** Per-locale canonical + hreflang alternates for a locale-free path ("/" or "/pandit"). */
export function localeAlternates(locale: Locale, path: string): Metadata["alternates"] {
  const langs = alternateLanguages(path);
  return {
    canonical: langs[locale],
    languages: { ...langs, "x-default": langs.en },
  };
}

export const noIndex: Metadata["robots"] = { index: false, follow: false };

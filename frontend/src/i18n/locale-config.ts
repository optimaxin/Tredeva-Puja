import config from "./locales.config.json";

/**
 * Data-driven locale registry (pure, no framework imports). The list comes from
 * locales.config.json; which of them are LIVE comes from NEXT_PUBLIC_ENABLED_LOCALES.
 */
export interface LocaleConfig {
  code: string;
  /** Native-script name shown in the language switch (never translated). */
  nativeName: string;
  /** BCP 47 tag for Intl formatting. */
  intl: string;
  /** Open Graph locale, e.g. "hi_IN". */
  ogLocale: string;
  /** Unicode script name (\p{Script=...}); drives the check and the font. */
  script: string;
  /** true = catalogue must have every English key. false = partial; gaps fall back. */
  complete: boolean;
  /** Catalogues merged under this one (after English), nearest last. */
  messageFallback: string[];
  /** Order in which DB content (en/hi columns) is tried. */
  contentFallback: string[];
}

export const LOCALE_CONFIGS = config.locales as LocaleConfig[];
export const ALL_LOCALE_CODES = LOCALE_CONFIGS.map((l) => l.code);
export const DEFAULT_LOCALE_CODE: string = config.default;

/**
 * Parses NEXT_PUBLIC_ENABLED_LOCALES ("en,hi,mr"): drops unknown codes and duplicates,
 * always keeps the default locale first. Empty or invalid input gives the safe default.
 */
export function parseEnabledLocales(raw: string | null | undefined): string[] {
  const wanted = (raw?.trim() ? raw : config.defaultEnabled)
    .split(",")
    .map((s) => s.trim().toLowerCase())
    .filter((c) => ALL_LOCALE_CODES.includes(c));
  const unique = [...new Set([DEFAULT_LOCALE_CODE, ...wanted])];
  // Keep the registry's order so the switcher is stable regardless of env ordering.
  return ALL_LOCALE_CODES.filter((c) => unique.includes(c));
}

export function getLocaleConfig(code: string): LocaleConfig {
  return (
    LOCALE_CONFIGS.find((l) => l.code === code) ??
    (LOCALE_CONFIGS.find((l) => l.code === DEFAULT_LOCALE_CODE) as LocaleConfig)
  );
}

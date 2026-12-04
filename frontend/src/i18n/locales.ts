/**
 * Locale helpers: pure functions, no framework imports, so they are trivial to test.
 */
import {
  ALL_LOCALE_CODES,
  DEFAULT_LOCALE_CODE,
  getLocaleConfig,
  parseEnabledLocales,
} from "./locale-config";

/** Every language the codebase knows (types only). */
export type Locale = "en" | "hi" | "mr" | "gu" | "bn" | "ta" | "te";
export const allLocales = ALL_LOCALE_CODES as readonly Locale[];

/**
 * Languages that are LIVE: NEXT_PUBLIC_ENABLED_LOCALES (default "en,hi"). Unreviewed,
 * model-drafted languages stay off until docs/i18n-review.md says they are signed off.
 */
export const locales = parseEnabledLocales(
  process.env.NEXT_PUBLIC_ENABLED_LOCALES,
) as readonly Locale[];
export const defaultLocale = DEFAULT_LOCALE_CODE as Locale;

/** Native-script names shown in the language switch (never translated). */
export const localeNames = Object.fromEntries(
  allLocales.map((l) => [l, getLocaleConfig(l).nativeName]),
) as Record<Locale, string>;

export function isLocale(value: unknown): value is Locale {
  return typeof value === "string" && (locales as readonly string[]).includes(value);
}

/** Returns a supported locale, falling back to the default. Accepts "hi-IN", "EN_us", etc. */
export function resolveLocale(input: string | null | undefined): Locale {
  if (!input) return defaultLocale;
  const base = input.trim().toLowerCase().split(/[-_]/)[0];
  return isLocale(base) ? base : defaultLocale;
}

/** Splits "/hi/admin?x=1" into its locale (if any) and the locale-free remainder. */
export function splitLocalePath(pathname: string): {
  locale: Locale | null;
  rest: string;
} {
  const [, first = "", ...others] = pathname.split("/");
  if (isLocale(first)) {
    const rest = "/" + others.join("/");
    return { locale: first, rest };
  }
  return { locale: null, rest: pathname.startsWith("/") ? pathname : `/${pathname}` };
}

/**
 * Builds the URL of the same page in another locale.
 * "/en/pandit" -> "/hi/pandit"; "/pandit" -> "/hi/pandit"; "/hi" -> "/en".
 */
export function switchLocalePath(pathname: string, target: Locale): string {
  const { rest } = splitLocalePath(pathname);
  const clean = rest === "/" ? "" : rest.replace(/\/+$/, "");
  return `/${target}${clean}`;
}

export interface LocaleOption {
  locale: Locale;
  label: string;
  active: boolean;
}

/** Options for the language switch, with the current one flagged. */
export function getLocaleOptions(current: Locale): LocaleOption[] {
  return locales.map((locale) => ({
    locale,
    label: localeNames[locale],
    active: locale === current,
  }));
}

/** hreflang alternates for a locale-free path such as "/" or "/pandit". */
export function alternateLanguages(path: string): Record<Locale, string> {
  return Object.fromEntries(locales.map((l) => [l, switchLocalePath(path, l)])) as Record<
    Locale,
    string
  >;
}

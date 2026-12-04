import { IntlMessageFormat } from "intl-messageformat";

export type Locale = "en" | "hi";
export const LOCALES: readonly Locale[] = ["en", "hi"];
export type Messages = { [key: string]: string | Messages };

export const isLocale = (v: unknown): v is Locale => v === "en" || v === "hi";

/** Dotted-path lookup into the nested next-intl catalogue ("catalog.title"). */
export function lookup(messages: Messages, key: string): string | undefined {
  let node: string | Messages | undefined = messages;
  for (const part of key.split(".")) {
    if (node === undefined || typeof node === "string") return undefined;
    node = node[part];
  }
  return typeof node === "string" ? node : undefined;
}

export type TranslateValues = Record<string, string | number | boolean | Date>;
export type Translate = (key: string, values?: TranslateValues) => string;

/**
 * Translator over the same ICU catalogues the web app uses (frontend/messages, copied by
 * `npm run sync:messages`). Falls back to the English catalogue, then to the key itself, so a missing
 * Hindi string degrades to English rather than showing a blank.
 */
export function createTranslator(locale: Locale, catalogues: Record<Locale, Messages>): Translate {
  const cache = new Map<string, IntlMessageFormat>();
  return (key, values) => {
    const raw = lookup(catalogues[locale], key) ?? lookup(catalogues.en, key);
    if (raw === undefined) return key;
    if (!values && !/[{<]/.test(raw)) return raw;
    const cacheKey = `${locale}:${key}`;
    let fmt = cache.get(cacheKey);
    if (!fmt) {
      try {
        fmt = new IntlMessageFormat(raw, locale);
      } catch {
        return raw;
      }
      cache.set(cacheKey, fmt);
    }
    try {
      const out = fmt.format(values);
      return Array.isArray(out) ? out.join("") : String(out);
    } catch {
      return raw;
    }
  };
}

/** Picks a launch locale: saved choice, else the device language, else the app default. */
export function resolveLocale(options: {
  saved?: string | null;
  device?: string | null;
  fallback: Locale;
}): Locale {
  if (isLocale(options.saved)) return options.saved;
  const device = options.device?.toLowerCase().split(/[-_]/)[0];
  if (isLocale(device)) return device;
  return options.fallback;
}

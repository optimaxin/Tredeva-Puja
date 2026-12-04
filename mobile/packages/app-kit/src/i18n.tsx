import AsyncStorage from "@react-native-async-storage/async-storage";
import { getLocales } from "expo-localization";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { createTranslator, resolveLocale, type Locale, type Translate } from "@tredeva/shared";
import { catalogues } from "@tredeva/shared/src/i18n/catalogues";

const KEY = "tredeva.locale";

interface I18nValue {
  locale: Locale;
  t: Translate;
  setLocale: (locale: Locale) => void;
}

const I18nContext = createContext<I18nValue | null>(null);

/** `defaultLocale` is "hi" for the pandit app (Hindi-first) and "en" for customers; a saved choice wins. */
export function I18nProvider({ defaultLocale, children }: { defaultLocale: Locale; children: ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>(defaultLocale);

  useEffect(() => {
    let live = true;
    AsyncStorage.getItem(KEY)
      .catch(() => null)
      .then((saved) => {
        const device = getLocales()[0]?.languageCode;
        // Pandit app ignores the device language: Hindi unless the pandit chose otherwise.
        const next = resolveLocale({
          saved,
          device: defaultLocale === "hi" ? null : device,
          fallback: defaultLocale,
        });
        if (live) setLocaleState(next);
      });
    return () => {
      live = false;
    };
  }, [defaultLocale]);

  const setLocale = useCallback((next: Locale) => {
    setLocaleState(next);
    AsyncStorage.setItem(KEY, next).catch(() => undefined);
  }, []);

  const value = useMemo<I18nValue>(
    () => ({ locale, setLocale, t: createTranslator(locale, catalogues) }),
    [locale, setLocale],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const v = useContext(I18nContext);
  if (!v) throw new Error("useI18n outside I18nProvider");
  return v;
}

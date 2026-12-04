import { useCallback } from "react";
import { useI18n } from "@tredeva/app-kit";
import { translate, type StringKey } from "./lib/strings-data";

export type { StringKey } from "./lib/strings-data";

export function useStrings() {
  const { locale } = useI18n();
  const t = useCallback((key: StringKey, vars?: Record<string, string | number>) => translate(locale, key, vars), [locale]);
  return { t, locale };
}

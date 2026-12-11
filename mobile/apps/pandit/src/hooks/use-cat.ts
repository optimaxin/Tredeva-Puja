import Constants from "expo-constants";
import { useCallback } from "react";
import { isApiError } from "@tredeva/shared";
import { useI18n } from "@tredeva/app-kit";
import { identityErrorKey } from "../lib/portal/errors";
import { webUrl } from "../lib/portal/live";

/**
 * Translator over the WEB message catalogue (frontend/messages, synced into the shared package), so screens ported
 * from the web portal reuse the exact same en/hi copy and keys. App-only strings stay in strings.ts.
 */
export function useCat() {
  const { t, locale } = useI18n();
  /** Message for any thrown value: backend error code -> identityErrors.<CODE>. */
  const err = useCallback(
    (e: unknown): string => {
      if (isApiError(e)) return t(identityErrorKey(e.code, e.status));
      return t("identityErrors.UNKNOWN");
    },
    [t],
  );
  return { c: t, locale, err };
}

/** Public web origin the app hands over to (live video, hiring form). Set EXPO_PUBLIC_WEB_URL / expo.extra.webUrl. */
export function webBase(): string {
  const extra = (Constants.expoConfig?.extra ?? {}) as Record<string, unknown>;
  return (process.env.EXPO_PUBLIC_WEB_URL?.trim() || (typeof extra.webUrl === "string" ? extra.webUrl.trim() : "") || "").replace(/\/+$/, "");
}

export function webLink(locale: "hi" | "en", path: string): string | null {
  const base = webBase();
  return base ? webUrl(base, locale, path) : null;
}

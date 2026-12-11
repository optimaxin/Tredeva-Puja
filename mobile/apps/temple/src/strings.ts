import { useCallback } from "react";
import { useI18n } from "@tredeva/app-kit";
import { apiErrorKey } from "./lib/errors";

/**
 * Strings come from the SAME catalogue as the web portal (frontend/messages, copied by `npm run sync:messages`):
 * `templePortal.*`, `auth.templeSignIn.*`, `auth.signInPage.*`, `identityErrors.*`. Hindi in that catalogue is
 * model-drafted (needs a native-speaker review before launch). Only labels that exist solely in the app are local.
 */
const local = {
  en: {
    appName: "Tredeva Temple",
    more: "More",
    moreTitle: "More",
    language: "Language",
    switchTo: "हिन्दी",
    version: "Version",
    notTemple: "This account is not a temple portal account. Temple logins are issued by Tredeva Puja.",
    unconfigured: "The app is not configured yet (Firebase).",
    receiptNote: "Receipts (PDF) can be downloaded from the website.",
    shareCsvTitle: "Share the CSV",
    csvEmpty: "Nothing to export.",
    dateHint: "YYYY-MM-DD",
    dateTimeHint: "YYYY-MM-DD HH:mm (India time)",
    openDevotees: "Devotee list",
    amountColumn: "Amount",
    seatsShort: "Seats",
    loadingMe: "Loading your temple",
    currentPwdMismatchHint: "Enter the password you signed in with.",
    enterEmail: "Enter a valid email address.",
    close: "Close",
    stat: "Details",
  },
  hi: {
    appName: "त्रेदेवा मंदिर",
    more: "और",
    moreTitle: "और",
    language: "भाषा",
    switchTo: "English",
    version: "संस्करण",
    notTemple: "यह मंदिर पोर्टल खाता नहीं है। मंदिर के लॉगिन Tredeva Puja द्वारा दिए जाते हैं।",
    unconfigured: "ऐप अभी सेट नहीं हुआ है (Firebase)।",
    receiptNote: "रसीदें (PDF) वेबसाइट से डाउनलोड की जा सकती हैं।",
    shareCsvTitle: "CSV साझा करें",
    csvEmpty: "निर्यात करने के लिए कुछ नहीं है।",
    dateHint: "YYYY-MM-DD",
    dateTimeHint: "YYYY-MM-DD HH:mm (भारतीय समय)",
    openDevotees: "भक्तों की सूची",
    amountColumn: "राशि",
    seatsShort: "स्थान",
    loadingMe: "आपका मंदिर लोड हो रहा है",
    currentPwdMismatchHint: "वही पासवर्ड डालें जिससे आपने लॉग इन किया।",
    enterEmail: "सही ईमेल पता डालें।",
    close: "बंद करें",
    stat: "विवरण",
  },
} as const;

export type LocalKey = keyof (typeof local)["en"];

export function useT() {
  const { t, locale } = useI18n();
  /** A `templePortal.*` catalogue string. */
  const tp = useCallback((key: string, vars?: Record<string, string | number>) => t(`templePortal.${key}`, vars), [t]);
  /** An app-only label. */
  const tl = useCallback((key: LocalKey) => local[locale][key], [locale]);
  /** A user-facing message for a thrown API error (catalogue `identityErrors.*`), falling back to the generic one. */
  const err = useCallback(
    (e: unknown): string => {
      const key = apiErrorKey(e);
      const msg = t(key);
      return msg === key ? t("identityErrors.UNKNOWN") : msg;
    },
    [t],
  );
  return { t, tp, tl, err, locale };
}

/** English / Hindi name pick (web `pickName`). */
export const pickName = (en: string, hi: string | null | undefined, locale: string): string => (locale === "hi" && hi ? hi : en);

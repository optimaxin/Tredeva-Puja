import type { L } from "@/content/sample/pages";
import type { Locale } from "@/i18n/locales";

/** Picks the text for the active locale from an { en, hi } pair. */
export function pick(text: L, locale: Locale | string): string {
  return locale === "hi" ? text.hi : text.en;
}

/** "₹2,499": whole rupees, Indian digit grouping. */
export function formatRupees(amount: number, locale: Locale | string): string {
  return new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  }).format(amount);
}

/** "4.9": one decimal, locale digits. */
export function formatRating(rating: number, locale: Locale | string): string {
  return new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  }).format(rating);
}

export function formatCount(n: number, locale: Locale | string): string {
  return new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN").format(n);
}

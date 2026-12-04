import type { Locale } from "@tredeva/shared";

/** The Hindi or English text of a bilingual API field, falling back to the other when empty. */
export function pick(locale: Locale, en: string | null | undefined, hi: string | null | undefined): string {
  const first = locale === "hi" ? hi : en;
  const second = locale === "hi" ? en : hi;
  return (first && first.trim()) || (second && second.trim()) || "";
}

/** Lowest price a puja can be booked for, or null when none of its modes is priced (not bookable yet). */
export function bookableModes<T extends { modes: { mode: "offline" | "online"; basePricePaise: number | null }[] }>(puja: T) {
  return puja.modes.filter((m) => m.basePricePaise !== null);
}

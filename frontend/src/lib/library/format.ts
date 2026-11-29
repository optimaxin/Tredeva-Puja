import type { VideoCard } from "./types";

/** Picks the English or Hindi text for a locale; falls back to the other language when empty. */
export function pickText(en: string, hi: string, locale: string): string {
  const primary = locale === "hi" ? hi : en;
  const other = locale === "hi" ? en : hi;
  return primary?.trim() ? primary : other;
}

export const videoTitle = (v: Pick<VideoCard, "titleEn" | "titleHi">, locale: string) =>
  pickText(v.titleEn, v.titleHi, locale);

/** schema.org duration, e.g. PT12M30S. */
export function isoDuration(seconds: number): string {
  const s = Math.max(0, Math.round(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return `PT${h ? `${h}H` : ""}${m ? `${m}M` : ""}${sec || (!h && !m) ? `${sec}S` : ""}`;
}

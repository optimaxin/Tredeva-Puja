/** Library display rules ported from frontend/src/lib/library/{format,player/format,player/markers}.ts. */
import type { MantraMarker, StepMarker, VideoCard } from "./types-discover";

/** "7:05" or "1:02:03" for a position in ms (never negative). */
export function formatClock(ms: number): string {
  const total = Math.max(0, Math.floor((Number.isFinite(ms) ? ms : 0) / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** Whole minutes, at least 1, for a card ("12 min"). */
export const durationMinutes = (seconds: number): number => Math.max(1, Math.round(seconds / 60));

/** English or Hindi text, falling back to the other language when empty. */
export function pickText(en: string, hi: string, locale: string): string {
  const primary = locale === "hi" ? hi : en;
  const other = locale === "hi" ? en : hi;
  return primary?.trim() ? primary : other;
}
export const videoTitle = (v: Pick<VideoCard, "titleEn" | "titleHi">, locale: string) => pickText(v.titleEn, v.titleHi, locale);

/** Sorted copy by start time (ties keep input order). */
export function sortByStart<T extends { startMs: number }>(markers: readonly T[]): T[] {
  return [...markers].sort((a, b) => a.startMs - b.startMs);
}

export type MantraLanguage = "hi" | "en";
export interface MantraLines {
  /** The large line. Devanagari first, always. */
  primary: string;
  secondary: string[];
}

/**
 * What a mantra prints. Devanagari is always the main line. In "hi" the secondary line is the transliteration; in "en"
 * the transliteration and then the English meaning. Absent fields are skipped, never printed blank.
 */
export function mantraLines(m: MantraMarker, language: MantraLanguage): MantraLines {
  const secondary: string[] = [];
  const tr = m.transliteration?.trim();
  const en = m.textEn?.trim();
  if (tr) secondary.push(tr);
  if (language === "en" && en) secondary.push(en);
  return { primary: m.textHi, secondary };
}

/** Watched share of a video in whole percent for the progress bar on a card; 0 when unknown. */
export function watchedPercent(video: Pick<VideoCard, "durationSeconds" | "progress">): number {
  const p = video.progress;
  if (!p || video.durationSeconds <= 0) return 0;
  if (p.completed) return 100;
  return Math.min(100, Math.max(0, Math.round((p.positionMs / (video.durationSeconds * 1000)) * 100)));
}

export type { MantraMarker, StepMarker };

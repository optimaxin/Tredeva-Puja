import type { LevelLike } from "@/lib/library/player/quality";

/** The slice of hls.js used here (what tests fake). */
export interface HlsInstance {
  loadSource(url: string): void;
  attachMedia(el: HTMLMediaElement): void;
  on(event: string, listener: (event: string, data: never) => void): void;
  destroy(): void;
  startLoad(startPosition?: number): void;
  recoverMediaError(): void;
  levels: LevelLike[];
  currentLevel: number;
}

export interface HlsStatic {
  new (config?: Record<string, unknown>): HlsInstance;
  isSupported(): boolean;
  Events: { MANIFEST_PARSED: string; ERROR: string; LEVEL_SWITCHED: string };
}

export type HlsLoader = () => Promise<HlsStatic>;

/** hls.js is ~500 KB: load it only when a player mounts (never on the list page). */
export const defaultHlsLoader: HlsLoader = async () =>
  (await import("hls.js")).default as unknown as HlsStatic;

export const NATIVE_HLS_TYPE = "application/vnd.apple.mpegurl";

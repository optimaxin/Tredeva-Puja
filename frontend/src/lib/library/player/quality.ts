/** Quality menu data (hls.js levels), kept free of hls.js types. */
export interface LevelLike {
  height: number;
  bitrate?: number;
}

export const AUTO_LEVEL = -1;

export interface QualityOption {
  /** hls.js level index, or -1 for automatic. */
  index: number;
  height: number | null;
}

/** "Auto" first, then the renditions from the best to the lowest, de-duplicated by height. */
export function qualityOptions(levels: readonly LevelLike[]): QualityOption[] {
  const byHeight = new Map<number, number>();
  levels.forEach((l, i) => {
    if (l.height > 0 && !byHeight.has(l.height)) byHeight.set(l.height, i);
  });
  const rest = [...byHeight.entries()]
    .sort((a, b) => b[0] - a[0])
    .map(([height, index]) => ({ index, height }));
  return [{ index: AUTO_LEVEL, height: null }, ...rest];
}

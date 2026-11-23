import { r2, seeded } from "./art";

/**
 * Deterministic star layout for <Starfield>. Pure and seeded (mulberry32), so the server
 * and the browser produce the identical markup (no hydration mismatch) and tests can assert
 * counts and ranges. Nothing here touches the DOM.
 */
export type StarDensity = "hero" | "section" | "sparse";
/** 0 = far (smallest, slowest), 1 = mid, 2 = near (largest, fastest). */
export type StarLayerIndex = 0 | 1 | 2;
/** 1 = 2px, 2 = 3px, 3 = 4.5px (see motion-ambient.css). */
export type StarSize = 1 | 2 | 3;

export interface Star {
  /** Percent of the layer box (kept inside 5-95 so edges never show while drifting). */
  x: number;
  y: number;
  size: StarSize;
  /** Resting opacity 0.45-0.95 (the group twinkle multiplies it). */
  o: number;
  /** A faint gold tint (about 1 in 9). */
  gold: boolean;
  /** Hidden on small screens (every second star), so mobile paints half the stars. */
  lite: boolean;
}

export interface StarGroup {
  layer: StarLayerIndex;
  /** Which shared twinkle keyframe (0 gentle, 1 sharp, 2 double pulse). */
  variant: 0 | 1 | 2;
  /** Twinkle period in seconds. */
  dur: number;
  /** Negative delay in seconds, so groups start at different phases. */
  delay: number;
  stars: Star[];
}

export interface ShootingStar {
  /** Start position, percent of the field. */
  x: number;
  y: number;
  /** Direction in degrees (downwards to the right). */
  angle: number;
  /** Seconds per cycle (the streak itself shows for about 7% of it). */
  dur: number;
  delay: number;
}

export interface StarfieldData {
  groups: StarGroup[];
  shooting: ShootingStar[];
  total: number;
}

/**
 * Stars per layer [far, mid, near] and twinkle groups per layer. Hero is capped at 84 stars
 * (budget: <= 90). Section and sparse densities are lighter for the rest of the site.
 */
export const DENSITY = {
  hero: { counts: [36, 30, 18], groups: [3, 4, 5] },
  section: { counts: [16, 12, 8], groups: [2, 2, 2] },
  sparse: { counts: [10, 6, 4], groups: [1, 2, 2] },
} as const satisfies Record<
  StarDensity,
  { counts: readonly [number, number, number]; groups: readonly [number, number, number] }
>;

const LAYER_SIZES: Record<StarLayerIndex, readonly StarSize[]> = {
  0: [1, 1, 1, 2],
  1: [2, 2, 2, 1, 3],
  2: [3, 3, 2, 3],
};
const LAYER_OPACITY: Record<StarLayerIndex, readonly [number, number]> = {
  0: [0.45, 0.7],
  1: [0.6, 0.85],
  2: [0.75, 0.95],
};

export function generateStars(
  density: StarDensity,
  seed = 7,
  shooting = density === "hero",
): StarfieldData {
  const rand = seeded(seed);
  const between = (a: number, b: number) => a + rand() * (b - a);
  const { counts, groups: groupCounts } = DENSITY[density];

  const groups: StarGroup[] = [];
  for (const layer of [0, 1, 2] as const) {
    const n = groupCounts[layer];
    const layerGroups: StarGroup[] = Array.from({ length: n }, (_, g) => {
      const dur = r2(between(3.4, 8.2));
      return {
        layer,
        variant: ((layer + g) % 3) as 0 | 1 | 2,
        dur,
        delay: r2(-between(0, dur)),
        stars: [],
      };
    });
    const sizes = LAYER_SIZES[layer];
    const [oMin, oMax] = LAYER_OPACITY[layer];
    for (let i = 0; i < counts[layer]; i++) {
      layerGroups[i % n].stars.push({
        x: r2(between(5, 95)),
        y: r2(between(5, 95)),
        size: sizes[Math.floor(rand() * sizes.length)],
        o: r2(between(oMin, oMax)),
        gold: rand() < 0.11,
        lite: i % 2 === 1,
      });
    }
    groups.push(...layerGroups);
  }

  const streaks: ShootingStar[] = shooting
    ? [
        {
          x: r2(between(8, 40)),
          y: r2(between(6, 30)),
          angle: r2(between(24, 36)),
          dur: r2(between(13, 17)),
          delay: r2(-between(2, 8)),
        },
      ]
    : [];

  return {
    groups,
    shooting: streaks,
    total: counts[0] + counts[1] + counts[2],
  };
}

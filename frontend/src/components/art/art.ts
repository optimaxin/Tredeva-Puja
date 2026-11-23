import type { SVGProps } from "react";

/**
 * Shared props for every art component. Art is decorative by default
 * (aria-hidden). Pass `title` to expose it to assistive tech as an image.
 * Colour comes from `currentColor`, so set it with a text-* class
 * (e.g. `text-gold`) and fade it with an opacity-* class.
 */
export interface ArtProps extends Omit<SVGProps<SVGSVGElement>, "title"> {
  /** Accessible name. When omitted the graphic is aria-hidden. */
  title?: string;
}

export function a11yProps(title?: string) {
  return title
    ? ({ role: "img", "aria-label": title } as const)
    : ({ "aria-hidden": true, focusable: false } as const);
}

/** Small deterministic PRNG (mulberry32) so server and client render identical output. */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const r2 = (n: number) => Math.round(n * 100) / 100;

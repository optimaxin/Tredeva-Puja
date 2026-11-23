import type { CSSProperties } from "react";
import { Chakra, Starfield } from "@/components/art";
import { PointerParallax } from "./pointer-parallax";

/** [left %, top %, tone, duration s, delay s, dx px, dy px, rotation deg]: kept to the left margin and far edge. */
const PETALS = [
  [2.5, 30, "saffron", 24, -3, 16, 52, 60],
  [4, 66, "gold", 28, -11, 14, 44, -50],
  [97, 76, "gold", 26, -15, -16, 40, -62],
] as const;

/**
 * The hero's background art (all aria-hidden, CSS motion): the white starfield (84 stars,
 * drifting, twinkling, one rare shooting star), the calm zone that keeps stars dim behind the
 * text column, and a few petals drifting along the left margin. The chakra emblem is NOT here:
 * it lives in the layout (HeroChakra) so it can never be cropped or overlapped. Pointer
 * parallax (desktop, fine pointer) shifts the two nearest star layers a few pixels.
 */
export function HeroArt() {
  return (
    <PointerParallax className="absolute inset-0 overflow-hidden">
      <Starfield density="hero" seed={7} />
      <div className="calm-zone" />
      {PETALS.map(([l, t, tone, dur, delay, dx, dy, rot], i) => (
        <span
          key={i}
          className="petal"
          data-tone={tone}
          style={
            {
              left: `${l}%`,
              top: `${t}%`,
              "--dur": `${dur}s`,
              "--delay": `${delay}s`,
              "--dx": `${dx}px`,
              "--dy": `${dy}px`,
              "--rot": `${rot}deg`,
            } as CSSProperties
          }
        />
      ))}
    </PointerParallax>
  );
}

/**
 * The hero's visual: the chakra emblem as a COMPLETE circle in its own cell of the hero grid
 * (never under the card, the booking bar or the trust row, never cut by the viewport).
 * <lg: a small centred emblem above the headline (164px) / ~300px at the top right on
 * tablets; lg+: the right column, as large as the column and the hero height allow (container
 * query: min(column width, row height, 600px)). The cell reserves its size, so no layout shift.
 */
export function HeroChakra() {
  return (
    <div
      aria-hidden="true"
      className="relative order-first mx-auto size-[164px] md:order-2 md:mx-0 md:ml-auto md:size-[300px] lg:col-span-5 lg:ml-0 lg:size-auto lg:min-h-[300px] lg:w-full lg:self-stretch"
    >
      <PointerParallax className="chakra-stage">
        <Chakra priority />
      </PointerParallax>
    </div>
  );
}

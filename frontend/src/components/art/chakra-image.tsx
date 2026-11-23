import Image from "next/image";
import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { FlickerDiya } from "./flicker-diya";
import { Lotus } from "./lotus";

export interface ChakraProps {
  className?: string;
  /** Load eagerly (use for the instance that is on screen at first paint). */
  priority?: boolean;
}

function OrbitStar() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true" className="size-full">
      <path
        d="M12 0c1 7 5 11 12 12-7 1-11 5-12 12-1-7-5-11-12-12 7-1 11-5 12-12z"
        fill="var(--starlight)"
      />
    </svg>
  );
}

/**
 * The hero emblem, built around the owner-supplied gold mandala (public/art/chakra-square.png,
 * a square crop centred on the mandala's visual centre, so it turns about its true centre).
 * It fills a square box (size it with `className`, e.g. a container-query width) and draws,
 * back to front: a soft breathing gold glow, a faint vignette ring, a thin hairline orbit
 * ring, the counter-rotating faint copy of the mandala (75s), the main mandala (110s per
 * turn, clockwise, with a static gold drop-shadow) and two orbit groups riding the ring: a
 * tiny diya and a lotus bud (clockwise, 100s, kept upright by a counter-rotation) and a star
 * and a spark (counter-clockwise, 70s). Everything moves by CSS transform/opacity only, no JS,
 * and stands still under reduced motion. The PNG is served as is (`unoptimized`): Next's optimizer would re-quantise it to 256 colours and band the gold gradients. Decorative (aria-hidden); the image has fixed
 * width/height so nothing shifts.
 *
 * The art is drawn at 84% of the box (so the orbit ring has breathing room); the source is
 * 440px wide, so keep the art under ~530 CSS px (it softens on retina): a larger PNG or an
 * SVG would be crisper.
 */
export function Chakra({ className, priority = false }: ChakraProps) {
  const img = (cls: string) => (
    <Image
      src="/art/chakra-square.png"
      alt=""
      aria-hidden="true"
      width={440}
      height={440}
      unoptimized
      priority={priority}
      draggable={false}
      className={cn("chakra-img", cls)}
    />
  );
  return (
    <div aria-hidden="true" className={cn("chakra relative aspect-square", className)}>
      <div className="chakra-glow" />
      <div className="chakra-vignette" />
      <svg className="chakra-ring" viewBox="0 0 100 100" fill="none">
        <circle
          cx="50"
          cy="50"
          r="49.5"
          stroke="var(--color-gold)"
          strokeOpacity="0.32"
          strokeWidth="1"
          vectorEffect="non-scaling-stroke"
        />
        <circle
          cx="50"
          cy="50"
          r="47"
          stroke="var(--starlight)"
          strokeOpacity="0.14"
          strokeWidth="1"
          strokeDasharray="1 7"
          strokeLinecap="round"
          vectorEffect="non-scaling-stroke"
        />
      </svg>

      <div className="px-layer chakra-art" style={{ "--pm": "-9px" } as CSSProperties}>
        {img("chakra-back")}
        {img("chakra-front")}
      </div>

      <div className="px-layer chakra-orbits" style={{ "--pm": "-5px" } as CSSProperties}>
        <div
          className="chakra-orbit chakra-orbit-a"
          style={{ "--orbit": "100s" } as CSSProperties}
        >
          <span className="orbit-item" style={{ top: "0.5%", left: "50%", width: "8%" }}>
            <span className="orbit-upright">
              <FlickerDiya className="h-auto w-full" />
            </span>
          </span>
          <span className="orbit-item" style={{ top: "99.5%", left: "50%", width: "9%" }}>
            <span className="orbit-upright">
              <Lotus className="h-auto w-full text-gold" />
            </span>
          </span>
        </div>
        <div
          className="chakra-orbit chakra-orbit-b"
          style={{ "--orbit": "70s" } as CSSProperties}
        >
          <span
            className="orbit-item"
            style={{ top: "50%", left: "99.5%", width: "4.5%" }}
          >
            <OrbitStar />
          </span>
          <span
            className="orbit-item orbit-dot"
            style={{ top: "50%", left: "0.5%", width: "1.6%" }}
          />
        </div>
      </div>
    </div>
  );
}

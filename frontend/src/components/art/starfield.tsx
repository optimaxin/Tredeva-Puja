import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { generateStars, type StarDensity } from "./starfield-data";

export interface StarfieldProps {
  /** hero (84 stars) | section (36, default) | sparse (20). */
  density?: StarDensity;
  /** Different (still deterministic) arrangement. */
  seed?: number;
  /** One occasional shooting star every ~12-20s. Default: hero only. */
  shooting?: boolean;
  className?: string;
}

const DEPTH = ["far", "mid", "near"] as const;

/**
 * Drifting, twinkling white stars for dark/indigo surfaces. Pure CSS: a server component with
 * no JS, no canvas. Positions come from a seeded PRNG, so SSR and the browser agree.
 *
 * Structure (compositor-friendly, only transform/opacity ever animate):
 *   3 depth layers (far / mid / near), each drifting on its own path and speed (one
 *   transform animation per layer), each split into a few twinkle groups (one opacity
 *   animation per group, 3 shared keyframe variants, phases staggered by negative delays).
 *   Hero: 84 star elements, 3 + 12 animated groups. Section: 36 stars, 3 + 6.
 *
 * Product-owner override of design.md §7 (which asks for gold, hero-only particles): the stars
 * are warm white (#fffef8, never pure white) on every blue surface. A few are faintly gold.
 * Reduced motion: stars render, static. Place inside a `relative overflow-hidden` parent
 * (<Section> does this for you via its `stars` prop).
 */
export function Starfield({
  density = "section",
  seed = 7,
  shooting,
  className,
}: StarfieldProps) {
  const data = generateStars(density, seed, shooting);

  return (
    <div
      aria-hidden="true"
      className={cn("starfield pointer-events-none absolute inset-0", className)}
      data-density={density}
    >
      {([0, 1, 2] as const).map((layer) => (
        <div key={layer} className="star-layer" data-depth={DEPTH[layer]}>
          {data.groups
            .filter((g) => g.layer === layer)
            .map((g, gi) => (
              <div
                key={gi}
                className="star-group"
                data-tw={g.variant}
                style={
                  {
                    "--tw-dur": `${g.dur}s`,
                    "--tw-delay": `${g.delay}s`,
                  } as CSSProperties
                }
              >
                {g.stars.map((s, i) => (
                  <span
                    key={i}
                    className={cn(
                      "star",
                      s.size === 1 ? "s1" : s.size === 2 ? "s2" : "s3",
                      s.gold && "sg",
                      s.lite && "sx",
                    )}
                    style={{ left: `${s.x}%`, top: `${s.y}%`, opacity: s.o }}
                  />
                ))}
              </div>
            ))}
        </div>
      ))}
      {data.shooting.map((s, i) => (
        <span
          key={i}
          className="shooting-star"
          style={
            {
              left: `${s.x}%`,
              top: `${s.y}%`,
              rotate: `${s.angle}deg`,
              "--ss-dur": `${s.dur}s`,
              "--ss-delay": `${s.delay}s`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  );
}

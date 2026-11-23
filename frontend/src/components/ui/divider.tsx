import { GrainTexture, Lotus, Yantra } from "@/components/art";
import { cn } from "@/lib/utils";
import { Reveal } from "./reveal";
import type { SectionVariant } from "./section";

// Hand-drawn, slightly irregular strokes: not a ruler line (design.md §12 craft touches).
const SQUIGGLE_A = "M2 8C22 3 38 12 64 7S104 3 134 8s56 5 80-1 52 3 84 2";
const SQUIGGLE_B = "M2 6C30 10 52 2 86 7s46 4 76-2 62 6 90 1 34 1 46 2";

export interface DividerProps {
  /** lotus (default) | yantra | wave. */
  variant?: "lotus" | "yantra" | "wave";
  className?: string;
}

/**
 * Ornamental in-section divider: organic hand-drawn strokes with a lotus or yantra at the
 * centre, or a single wandering wave. Colour follows the surface (gold on dark, gold-ink
 * on light), at reduced opacity. Decorative (aria-hidden). The strokes draw themselves in
 * (stroke-dashoffset) when the divider scrolls into view; visible at once without JS or with
 * reduced motion.
 */
export function Divider({ variant = "lotus", className }: DividerProps) {
  const stroke = (d: string, flip = false) => (
    <svg
      viewBox="0 0 300 14"
      preserveAspectRatio="none"
      aria-hidden="true"
      className={cn("h-3.5 min-w-0 flex-1", flip && "-scale-x-100")}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.25}
      strokeLinecap="round"
    >
      <path className="draw-path" pathLength={1} d={d} />
    </svg>
  );

  if (variant === "wave") {
    return (
      <Reveal
        direction="fade"
        role="separator"
        aria-hidden="true"
        className={cn("text-ctx-accent/60", className)}
      >
        <svg
          viewBox="0 0 600 24"
          preserveAspectRatio="none"
          className="h-5 w-full"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.25}
          strokeLinecap="round"
        >
          <path
            className="draw-path"
            pathLength={1}
            d="M2 14C40 4 70 22 120 12S200 2 250 13s92 9 140-2 120 8 208 1"
          />
        </svg>
      </Reveal>
    );
  }

  return (
    <Reveal
      direction="fade"
      role="separator"
      aria-hidden="true"
      className={cn("flex items-center gap-4 text-ctx-accent/60", className)}
    >
      {stroke(SQUIGGLE_A)}
      {variant === "yantra" ? (
        <Yantra className="size-12 shrink-0 text-ctx-accent" />
      ) : (
        <Lotus className="h-auto w-14 shrink-0 text-ctx-accent" />
      )}
      {stroke(SQUIGGLE_B, true)}
    </Reveal>
  );
}

export const WAVES = [
  "M0 70C120 30 220 100 360 70S600 20 760 60s280 50 420 2 200-32 260-4V120H0Z",
  "M0 40C180 90 320 10 520 50s320 50 500-5 280-25 420 25V120H0Z",
  "M0 84C200 60 380 100 560 76c80-10 120-46 160-56 40 10 80 46 160 56 180 24 360-16 560 8V120H0Z",
] as const;

const bg: Record<SectionVariant, string> = {
  dark: "bg-indigo-deep",
  indigo: "bg-indigo",
  ivory: "bg-ivory",
  cream: "bg-cream",
};
export const waveFill: Record<SectionVariant, string> = {
  dark: "fill-indigo-deep",
  indigo: "fill-indigo",
  ivory: "fill-ivory",
  cream: "fill-cream",
};

export interface WaveDividerProps {
  /** Colour of the section ABOVE the strip. */
  from: SectionVariant;
  /** Colour of the section BELOW the strip (the wave is drawn in this colour). */
  to: SectionVariant;
  /** Which hand-drawn contour: 1, 2, or 3 (3 has a lotus-tip peak in the middle). */
  shape?: 1 | 2 | 3;
  /** Mirror horizontally to vary neighbouring transitions. */
  flip?: boolean;
  /**
   * Lay the same film grain over the strip that the neighbouring <Section>s carry, so the
   * strip and the sections share one texture and no hard seam shows between them. Use when
   * the sections around the strip have grain (dark ones always do; give light ones `noise`).
   */
  grain?: boolean;
  className?: string;
}

/**
 * Organic section transition (replaces a straight edge). Place BETWEEN two <Section>s:
 *   <Section variant="dark">…</Section>
 *   <WaveDivider from="dark" to="ivory" />
 *   <Section variant="ivory">…</Section>
 * The strip is 40-88px tall (fluid) and sits flush against both sections.
 */
export function WaveDivider({
  from,
  to,
  shape = 1,
  flip = false,
  grain = false,
  className,
}: WaveDividerProps) {
  return (
    <div
      aria-hidden="true"
      className={cn("relative z-10 leading-[0]", bg[from], className)}
    >
      <svg
        viewBox="0 0 1440 120"
        preserveAspectRatio="none"
        className={cn(
          "-mb-px block h-[clamp(40px,6vw,88px)] w-full",
          waveFill[to],
          flip && "-scale-x-100",
        )}
      >
        <path d={WAVES[shape - 1]} />
      </svg>
      {/* covers the sub-pixel hairline where the strip meets the next section */}
      <span
        aria-hidden="true"
        className={cn("absolute inset-x-0 -bottom-px z-[2] h-[2px]", bg[to])}
      />
      {grain ? <GrainTexture opacity={0.033} /> : null}
    </div>
  );
}

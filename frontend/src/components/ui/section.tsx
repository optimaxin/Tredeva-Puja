import type { ComponentProps, ElementType, ReactNode } from "react";
import {
  AmbientGate,
  GrainTexture,
  Lotus,
  Mandala,
  OmWatermark,
  Starfield,
  Yantra,
  type StarDensity,
} from "@/components/art";
import { cn } from "@/lib/utils";
import { WAVES, waveFill } from "./divider";

export type SectionVariant = "dark" | "indigo" | "ivory" | "cream";
export type SectionPattern = "mandala" | "yantra" | "lotus" | "om";
export type SectionSize = "default" | "compact" | "expansive" | "hero" | "none";
export type SectionGlow = "top-left" | "top-right" | "bottom-left" | "bottom-right";

const variants: Record<SectionVariant, string> = {
  dark: "surface-dark bg-indigo-deep text-on-dark",
  indigo: "surface-dark bg-indigo text-on-dark",
  ivory: "surface-light bg-ivory text-ink",
  cream: "surface-light bg-cream text-ink",
};

const sizes: Record<SectionSize, string> = {
  /** 120px (desktop) / 80px (mobile) above and below. */
  default: "py-section",
  /** Compact strip (design.md §12: at least one per page, < 300px): trust bars, CTAs. */
  compact: "py-subsection",
  /** Expansive: at least a full viewport tall. */
  expansive: "flex min-h-svh flex-col justify-center py-section",
  /** Hero: 100dvh (min 600px), content vertically centred, clears the fixed nav. */
  hero: "flex min-h-[max(600px,100dvh)] flex-col justify-center pt-[calc(var(--nav-h)+2rem)] pb-section",
  none: "",
};

const glowPos: Record<SectionGlow, string> = {
  "top-left": "-top-48 -left-48",
  "top-right": "-top-48 -right-48",
  "bottom-left": "-bottom-48 -left-48",
  "bottom-right": "-right-48 -bottom-48",
};

const patternBox: Record<SectionPattern, string> = {
  mandala: "size-[min(120vw,980px)]",
  yantra: "size-[min(110vw,820px)]",
  lotus: "w-[min(110vw,900px)]",
  om: "size-[min(80vw,620px)]",
};

const patternPos = {
  right: "top-1/2 -right-[22%] -translate-y-1/2",
  left: "top-1/2 -left-[22%] -translate-y-1/2",
  center: "top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2",
  "bottom-right": "-right-[18%] -bottom-[28%]",
  "top-left": "-top-[28%] -left-[18%]",
} as const;
export type SectionPatternPosition = keyof typeof patternPos;

export interface ContainerProps extends ComponentProps<"div"> {
  as?: ElementType;
}

/** Content container: max 1200px, grid margin 20 / 40 / 120px (design.md §4). */
export function Container({ as: Tag = "div", className, ...props }: ContainerProps) {
  return <Tag className={cn("container-page", className)} {...props} />;
}

export interface SectionProps extends Omit<ComponentProps<"section">, "title"> {
  /**
   * dark (indigo-deep) | indigo (secondary dark) | ivory (page light) | cream (secondary light).
   * Alternate dark and light down the page. Sets the surface context (--ctx-*) that
   * Eyebrow, SectionHeading, Card, Input etc. read.
   */
  variant?: SectionVariant;
  /** Grain overlay (design.md §12). Defaults to on for dark/indigo, off for light. */
  noise?: boolean;
  /** Sacred-geometry texture at 4-6% opacity, bleeding off an edge. */
  pattern?: SectionPattern | false;
  patternPosition?: SectionPatternPosition;
  /** Pattern opacity, clamped to 0.03-0.08 (spec: 0.04-0.06). Default 0.05. */
  patternOpacity?: number;
  /**
   * Slow ambient motion for the pattern: mandala/yantra turn (260s, alternating direction by
   * position), lotus/om float. Default true; off under reduced motion regardless.
   */
  patternMotion?: boolean;
  /**
   * Drifting, twinkling white stars (a product-owner override of design.md §7). Default: on for
   * dark/indigo sections at the light "section" density (the fuller "hero" density for `size="expansive"`), off for light ones. Pass a density
   * ("hero" | "section" | "sparse") to choose, or `false` to opt out.
   */
  stars?: boolean | StarDensity;
  /** Pause ambient animation inside this section while it is off-screen even if the section itself draws no stars/pattern (e.g. the hero, which supplies its own art). */
  ambient?: boolean;
  /** Large blurred gold circle at 8% (craft touch from design.md §12). */
  glow?: SectionGlow | false;
  /** Signature hero gradient. Dark/indigo only. ALWAYS paired with grain (no bare gradients). */
  gradient?: boolean;
  /** Height rhythm: default | compact | expansive | hero | none. Vary these (design.md §12 #8). */
  size?: SectionSize;
  /** Add padding for the fixed nav (use on the first section of a page that is not `size="hero"`). */
  underNav?: boolean;
  /** Wrap children in <Container>. Set false for full-bleed layouts. Default true. */
  contained?: boolean;
  /** Extra classes for the inner content wrapper. */
  innerClassName?: string;
  /** Render something absolutely positioned behind the content (e.g. a photo with scrim). */
  background?: ReactNode;
  /**
   * Draw an organic wave along the bottom edge in the colour of the NEXT section, inside this
   * section (so gradients and grain continue behind it, with no flat seam). Add enough bottom
   * padding for the 40-88px strip. Prefer this to <WaveDivider> after gradient or grained sections.
   */
  waveTo?: SectionVariant;
  waveShape?: 1 | 2 | 3;
  waveFlip?: boolean;
}

/**
 * Page section wrapper. Layers, bottom to top: background colour/gradient, optional
 * `background` node, blurred gold glow, sacred pattern, grain, then content (z-10).
 */
export function Section({
  variant = "ivory",
  noise,
  pattern = false,
  patternPosition = "right",
  patternOpacity = 0.05,
  patternMotion = true,
  stars,
  ambient = false,
  glow = false,
  gradient = false,
  size = "default",
  underNav = false,
  contained = true,
  className,
  innerClassName,
  background,
  waveTo,
  waveShape = 1,
  waveFlip = false,
  children,
  ...props
}: SectionProps) {
  const dark = variant === "dark" || variant === "indigo";
  const useGradient = gradient && dark;
  // Gradients must always carry texture (design.md §12): grain is forced on with them.
  const grainOn = useGradient ? true : (noise ?? dark);
  const opacity = Math.min(0.08, Math.max(0.03, patternOpacity));
  const starDensity: StarDensity | null =
    stars === false || (stars === undefined && !dark)
      ? null
      : typeof stars === "string"
        ? stars
        : size === "expansive"
          ? "hero" // a 150vh+ section needs the fuller sky or it reads as empty
          : "section";
  const spins = patternMotion && (pattern === "mandala" || pattern === "yantra");
  const floats = patternMotion && (pattern === "lotus" || pattern === "om");
  // Alternate the turning direction by side so neighbouring watermarks never turn in lockstep.
  const dir = patternPosition === "left" || patternPosition === "top-left" ? "ccw" : "cw";
  const spinProps = spins
    ? ({ "data-dir": dir } as const)
    : ({} as Record<string, never>);

  const patternEl =
    pattern === "mandala" ? (
      <Mandala className={cn("size-full", spins && "pattern-spin")} {...spinProps} />
    ) : pattern === "yantra" ? (
      <Yantra className={cn("size-full", spins && "pattern-spin")} {...spinProps} />
    ) : pattern === "lotus" ? (
      <Lotus className={cn("h-auto w-full", floats && "pattern-float")} />
    ) : pattern === "om" ? (
      <OmWatermark className={cn("size-full", floats && "pattern-float")} />
    ) : null;

  const content = contained ? (
    <Container className={innerClassName}>{children}</Container>
  ) : innerClassName ? (
    <div className={innerClassName}>{children}</div>
  ) : (
    children
  );

  return (
    <section
      className={cn(
        "relative isolate overflow-clip",
        variants[variant],
        useGradient && "bg-grad-hero",
        sizes[size],
        underNav && size !== "hero" && "pt-[calc(var(--nav-h)+var(--subsection-y))]",
        className,
      )}
      {...props}
    >
      {starDensity ? <Starfield density={starDensity} /> : null}
      {background}
      {glow ? (
        <div
          aria-hidden="true"
          className={cn(
            "pointer-events-none absolute size-[480px] rounded-full bg-gold/[0.08] blur-[120px]",
            glowPos[glow],
          )}
        />
      ) : null}
      {patternEl ? (
        <div
          aria-hidden="true"
          className={cn(
            "scroll-parallax pointer-events-none absolute",
            dark ? "text-gold" : "text-indigo",
            patternBox[pattern as SectionPattern],
            patternPos[patternPosition],
          )}
          style={{ opacity }}
        >
          {patternEl}
        </div>
      ) : null}
      {grainOn ? <GrainTexture opacity={dark ? 0.035 : 0.03} /> : null}
      <div className="relative z-10">{content}</div>
      {ambient || starDensity || spins || floats ? <AmbientGate /> : null}
      {waveTo ? (
        <svg
          aria-hidden="true"
          viewBox="0 0 1440 120"
          preserveAspectRatio="none"
          className={cn(
            "pointer-events-none absolute inset-x-0 -bottom-px z-20 block h-[clamp(40px,6vw,88px)] w-full",
            waveFill[waveTo],
            waveFlip && "-scale-x-100",
          )}
        >
          <path d={WAVES[waveShape - 1]} />
        </svg>
      ) : null}
    </section>
  );
}

import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";

export interface GrainTextureProps {
  /** 0.03 - 0.04 per design.md §12 (clamped to 0.02-0.05). Default 0.035. */
  opacity?: number;
  className?: string;
}

/**
 * Film-grain noise layer (feTurbulence SVG, design.md §12) that stops gradients and flat
 * fills looking "AI-generated". Absolutely positioned: put it inside a `relative` parent
 * and keep content above it (it sits at z-index 1; <Section> handles this for you).
 */
export function GrainTexture({ opacity = 0.035, className }: GrainTextureProps) {
  const o = Math.min(0.05, Math.max(0.02, opacity));
  return (
    <div
      aria-hidden="true"
      className={cn("grain-layer", className)}
      style={{ "--grain-opacity": o } as CSSProperties}
    />
  );
}

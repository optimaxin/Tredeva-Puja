"use client";

import {
  useEffect,
  useRef,
  type ComponentProps,
  type CSSProperties,
  type ElementType,
} from "react";
import { prefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";
import { cn } from "@/lib/utils";

/**
 * Shared progressive-enhancement logic. Content is VISIBLE by default (server HTML,
 * no JS, reduced motion, already on screen). Only elements that are below the fold
 * when hydrated are set to data-reveal="pending" (hidden, shifted 24px); an
 * IntersectionObserver (threshold 0.15, design.md §7) then flips them to "in", which
 * plays the fade-up. Styles live in src/styles/motion.css and only apply under
 * (prefers-reduced-motion: no-preference).
 */
function useRevealOnScroll<T extends HTMLElement>(threshold = 0.15) {
  const ref = useRef<T>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (prefersReducedMotion() || typeof IntersectionObserver === "undefined") return;

    // Already (mostly) in view when hydrated: leave it alone, no flash.
    const rect = el.getBoundingClientRect();
    if (rect.top < window.innerHeight * 0.9) return;

    el.dataset.reveal = "pending";
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          el.dataset.reveal = "in";
          io.disconnect();
        }
      },
      { threshold },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [threshold]);

  return ref;
}

/** Where a revealed element comes from: up (default 24px fade-up), left/right slide, scale, or a plain fade. */
export type RevealDirection = "up" | "left" | "right" | "scale" | "fade";

export interface RevealProps extends ComponentProps<"div"> {
  as?: ElementType;
  /** Entrance direction. Default "up". */
  direction?: RevealDirection;
  /** Extra delay in ms before the fade-up starts. */
  delay?: number;
  /** IntersectionObserver threshold. Default 0.15. */
  threshold?: number;
}

/** Fade-up on scroll into view. Wrap any block. Visible without JS / with reduced motion. */
export function Reveal({
  as: Tag = "div",
  delay = 0,
  direction = "up",
  threshold,
  className,
  style,
  ...props
}: RevealProps) {
  const ref = useRevealOnScroll<HTMLElement>(threshold);
  return (
    <Tag
      ref={ref}
      className={className}
      data-reveal-dir={direction === "up" ? undefined : direction}
      style={{ "--reveal-delay": `${delay}ms`, ...style } as CSSProperties}
      {...props}
    />
  );
}

export interface RevealStaggerProps extends ComponentProps<"div"> {
  as?: ElementType;
  /** Entrance direction of every child. Default "up". */
  direction?: RevealDirection;
  /** Delay between children in ms. Default 100 (design.md §7). Up to 12 children are staggered. */
  step?: number;
  threshold?: number;
}

/** Container whose DIRECT children fade up one after another when it scrolls into view. */
export function RevealStagger({
  as: Tag = "div",
  step = 100,
  direction = "up",
  threshold,
  className,
  style,
  ...props
}: RevealStaggerProps) {
  const ref = useRevealOnScroll<HTMLElement>(threshold);
  return (
    <Tag
      ref={ref}
      className={cn("reveal-stagger", className)}
      data-reveal-dir={direction === "up" ? undefined : direction}
      style={{ "--stagger": `${step}ms`, ...style } as CSSProperties}
      {...props}
    />
  );
}

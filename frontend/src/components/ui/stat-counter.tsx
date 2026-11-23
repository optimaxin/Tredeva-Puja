"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { prefersReducedMotion } from "@/hooks/use-prefers-reduced-motion";
import { cn } from "@/lib/utils";

export interface StatCounterProps {
  /** The real, final number. Rendered as-is on the server, without JS and with reduced motion. */
  value: number;
  label: string;
  prefix?: string;
  suffix?: string;
  /** Fraction digits shown (e.g. 1 for 4.9). Default 0. */
  decimals?: number;
  /** BCP-47 tag used for number formatting. Default "en-IN". Pass the page locale. */
  locale?: string;
  /** Count-up duration in ms. Default 1800. */
  durationMs?: number;
  /** Optional small annotation (e.g. a handwritten note). */
  note?: ReactNode;
  className?: string;
}

export function formatStat(value: number, locale: string, decimals: number) {
  return new Intl.NumberFormat(locale, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(value);
}

/**
 * Big Cormorant number that counts up when scrolled into view (design.md §5.5).
 * The FINAL value is in the server HTML, so it is correct without JS and under
 * prefers-reduced-motion (no animation at all). Screen readers always get the final value.
 * Pass real data only.
 */
export function StatCounter({
  value,
  label,
  prefix = "",
  suffix = "",
  decimals = 0,
  locale = "en-IN",
  durationMs = 1800,
  note,
  className,
}: StatCounterProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const numRef = useRef<HTMLSpanElement>(null);
  const finalText = formatStat(value, locale, decimals);

  useEffect(() => {
    const root = rootRef.current;
    const num = numRef.current;
    if (!root || !num) return;
    if (prefersReducedMotion() || typeof IntersectionObserver === "undefined") return;

    let raf = 0;
    const show = (v: number) => {
      num.textContent = formatStat(v, locale, decimals);
    };
    const rect = root.getBoundingClientRect();
    if (rect.top >= window.innerHeight) show(0); // off-screen: start from zero, unseen

    const io = new IntersectionObserver(
      (entries) => {
        if (!entries.some((e) => e.isIntersecting)) return;
        io.disconnect();
        const t0 = performance.now();
        const tick = (now: number) => {
          const p = Math.min(1, (now - t0) / durationMs);
          show(value * (1 - Math.pow(1 - p, 4))); // ease-out quart
          if (p < 1) raf = requestAnimationFrame(tick);
          else show(value);
        };
        show(0);
        raf = requestAnimationFrame(tick);
      },
      { threshold: 0.4 },
    );
    io.observe(root);
    return () => {
      io.disconnect();
      cancelAnimationFrame(raf);
      show(value);
    };
  }, [value, locale, decimals, durationMs]);

  return (
    <div
      ref={rootRef}
      className={cn("flex flex-col gap-2", className)}
      data-testid="stat-counter"
    >
      <p className="type-numeral text-[clamp(3rem,2rem+3.4vw,4.5rem)] text-ctx-accent">
        <span aria-hidden="true">
          {prefix}
          <span ref={numRef}>{finalText}</span>
          {suffix}
        </span>
        <span className="sr-only">
          {prefix}
          {finalText}
          {suffix}
        </span>
      </p>
      <p className="type-body text-ctx-body">{label}</p>
      {note ? <div className="type-body-sm text-ctx-muted">{note}</div> : null}
    </div>
  );
}

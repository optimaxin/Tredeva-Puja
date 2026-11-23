"use client";

import { useEffect, useRef, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const FINE_DESKTOP =
  "(hover: hover) and (pointer: fine) and (min-width: 1024px) and (prefers-reduced-motion: no-preference)";

/**
 * Soft pointer parallax for the hero's layered art. A tiny client island: it only writes two
 * CSS variables (--px / --py, -1..1) on its own element, at most once per animation frame;
 * all movement is CSS `translate` (transform-only, see motion-ambient.css `.px-layer` and the
 * star layers). Inactive on touch, below 1024px and under reduced motion (the art then
 * simply never moves with the pointer). Children are server-rendered and passed through.
 */
export function PointerParallax({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = ref.current;
    const host = el?.closest("section");
    if (!el || !host || !window.matchMedia) return;
    const mq = window.matchMedia(FINE_DESKTOP);
    if (!mq.matches) return;

    let raf = 0;
    let nx = 0;
    let ny = 0;
    const apply = () => {
      raf = 0;
      el.style.setProperty("--px", nx.toFixed(3));
      el.style.setProperty("--py", ny.toFixed(3));
    };
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(apply);
    };
    const onMove = (e: PointerEvent) => {
      const r = host.getBoundingClientRect();
      nx = Math.max(-1, Math.min(1, ((e.clientX - r.left) / r.width - 0.5) * 2));
      ny = Math.max(-1, Math.min(1, ((e.clientY - r.top) / r.height - 0.5) * 2));
      schedule();
    };
    const onLeave = () => {
      nx = 0;
      ny = 0;
      schedule();
    };
    host.addEventListener("pointermove", onMove, { passive: true });
    host.addEventListener("pointerleave", onLeave);
    return () => {
      host.removeEventListener("pointermove", onMove);
      host.removeEventListener("pointerleave", onLeave);
      if (raf) cancelAnimationFrame(raf);
      el.style.removeProperty("--px");
      el.style.removeProperty("--py");
    };
  }, []);

  return (
    <div ref={ref} aria-hidden="true" className={cn("px-host", className)}>
      {children}
    </div>
  );
}

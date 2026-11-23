import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { r2, seeded } from "./art";

export interface ParticlesProps {
  /** 15-25 per design.md §7 (clamped). Default 20. */
  count?: number;
  /** Change for a different (but still deterministic) arrangement. */
  seed?: number;
  className?: string;
}

/**
 * Ambient diya-spark particles. HERO ONLY (design.md §7): never use elsewhere.
 * 15-25 gold dots drifting very slowly (15-30s loops), opacity 0.12-0.3, animating only
 * transform + opacity. Pure CSS (a server component, no JS), and removed entirely under
 * prefers-reduced-motion. Place inside a `relative overflow-hidden` parent.
 */
export function Particles({ count = 20, seed = 11, className }: ParticlesProps) {
  const n = Math.min(25, Math.max(15, Math.round(count)));
  const rand = seeded(seed);
  const between = (a: number, b: number) => a + rand() * (b - a);

  return (
    <div
      aria-hidden="true"
      className={cn(
        "particles pointer-events-none absolute inset-0 overflow-hidden",
        className,
      )}
    >
      {Array.from({ length: n }, (_, i) => {
        const dur = between(15, 30);
        const style = {
          position: "absolute",
          left: `${r2(between(2, 98))}%`,
          top: `${r2(between(15, 98))}%`,
          width: `${r2(between(3, 6))}px`,
          height: `${r2(between(3, 6))}px`,
          borderRadius: "50%",
          background:
            "radial-gradient(circle, rgb(201 168 76 / 0.8) 0%, transparent 70%)",
          opacity: 0.2,
          "--o": r2(between(0.14, 0.3)),
          "--dur": `${r2(dur)}s`,
          "--delay": `${r2(-between(0, dur))}s`,
          "--dx": `${r2(between(10, 40))}px`,
          "--dy": `${r2(-between(30, 60))}px`,
          "--dx2": `${r2(-between(10, 30))}px`,
          "--dy2": `${r2(-between(60, 100))}px`,
          "--dx3": `${r2(between(10, 40))}px`,
          "--dy3": `${r2(-between(20, 50))}px`,
        } as CSSProperties;
        return <span key={i} className="particle" style={style} />;
      })}
    </div>
  );
}

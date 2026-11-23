import Image from "next/image";
import type { CSSProperties } from "react";
import { cn } from "@/lib/utils";
import { r2 } from "./art";

const C = 200; // viewBox centre

/** Pointed petal (lens) between radii r1..r2, pointing up, half-width w. */
function petal(r1: number, r2: number, w: number) {
  const mid = (r1 + r2) / 2;
  return `M${C} ${C - r1}Q${C + w} ${C - mid} ${C} ${C - r2}Q${C - w} ${C - mid} ${C} ${C - r1}Z`;
}

/** Rounded (ogee-style) petal: wider belly, softer tip. */
function roundPetal(r1: number, r2: number, w: number) {
  const mid = r1 + (r2 - r1) * 0.45;
  return `M${C} ${C - r1}C${C + w} ${C - mid} ${C + w * 0.55} ${C - r2 + 10} ${C} ${C - r2}C${C - w * 0.55} ${C - r2 + 10} ${C - w} ${C - mid} ${C} ${C - r1}Z`;
}

function around(count: number, offset = 0) {
  return Array.from({ length: count }, (_, i) => r2((360 / count) * i + offset));
}

function dot(angle: number, radius: number) {
  const t = (angle - 90) * (Math.PI / 180);
  return { x: r2(C + radius * Math.cos(t)), y: r2(C + radius * Math.sin(t)) };
}

const GOLD = "var(--color-gold)";
const CORAL = "var(--color-saffron)";

export interface OmMandalaProps {
  className?: string;
}

/**
 * Om on a hand-drawn mandala. The mandala is three stacked SVG layers that turn at
 * different speeds and in alternating directions (outer 24 gold petals clockwise, middle
 * 16 coral petals counter-clockwise, inner 12 lotus petals clockwise), over a soft glow.
 * The owner-supplied Om (public/art/om.png) stays upright in the centre.
 *
 * Fills a square box: size it with `className` (it needs a width). Decorative (aria-hidden),
 * pure CSS transform animation, still under reduced motion. The PNG is served as is
 * (`unoptimized`) so the gradient fills are not re-quantised.
 */
export function OmMandala({ className }: OmMandalaProps) {
  const outer = around(24);
  const outerDots = around(24, 7.5);
  const middle = around(16);
  const inner = around(12);
  const innerDots = around(12, 15);

  const layer = "pattern-spin absolute inset-0 size-full";

  return (
    <div aria-hidden="true" className={cn("relative aspect-square", className)}>
      {/* soft warm glow so the Om lifts off the indigo */}
      <div
        className="absolute inset-[8%] rounded-full motion-safe:animate-[halo-breathe_9s_ease-in-out_infinite]"
        style={{
          background:
            "radial-gradient(circle, rgba(232,101,46,0.28) 0%, rgba(201,168,76,0.12) 42%, transparent 70%)",
        }}
      />

      {/* outer layer: dotted ring, 24 gold petals, dots between the tips */}
      <svg
        viewBox="0 0 400 400"
        fill="none"
        className={layer}
        style={{ "--spin": "180s" } as CSSProperties}
      >
        <circle
          cx={C}
          cy={C}
          r="192"
          stroke={GOLD}
          strokeOpacity="0.4"
          strokeWidth="2"
          strokeDasharray="0.5 9"
          strokeLinecap="round"
        />
        {outer.map((a) => (
          <path
            key={a}
            d={petal(138, 184, 17)}
            transform={`rotate(${a} ${C} ${C})`}
            stroke={GOLD}
            strokeOpacity="0.85"
            strokeWidth="1.25"
            strokeLinejoin="round"
            fill={GOLD}
            fillOpacity="0.07"
          />
        ))}
        {outerDots.map((a) => {
          const p = dot(a, 176);
          return (
            <circle key={a} cx={p.x} cy={p.y} r="2.4" fill={GOLD} fillOpacity="0.8" />
          );
        })}
        <circle
          cx={C}
          cy={C}
          r="136"
          stroke={GOLD}
          strokeOpacity="0.45"
          strokeWidth="1"
        />
      </svg>

      {/* middle layer: 16 coral petals, counter-clockwise */}
      <svg
        viewBox="0 0 400 400"
        fill="none"
        className={layer}
        data-dir="ccw"
        style={{ "--spin": "120s" } as CSSProperties}
      >
        {middle.map((a) => (
          <path
            key={a}
            d={roundPetal(98, 132, 21)}
            transform={`rotate(${a} ${C} ${C})`}
            stroke={CORAL}
            strokeOpacity="0.85"
            strokeWidth="1.25"
            strokeLinejoin="round"
            fill={CORAL}
            fillOpacity="0.1"
          />
        ))}
        {middle.map((a) => {
          const p = dot(a + 11.25, 118);
          return <circle key={a} cx={p.x} cy={p.y} r="2" fill={GOLD} fillOpacity="0.7" />;
        })}
        <circle cx={C} cy={C} r="96" stroke={GOLD} strokeOpacity="0.5" strokeWidth="1" />
        <circle
          cx={C}
          cy={C}
          r="92"
          stroke={GOLD}
          strokeOpacity="0.35"
          strokeWidth="1"
          strokeDasharray="2 5"
          strokeLinecap="round"
        />
      </svg>

      {/* inner layer: 12 lotus petals around the Om, clockwise */}
      <svg
        viewBox="0 0 400 400"
        fill="none"
        className={layer}
        style={{ "--spin": "90s" } as CSSProperties}
      >
        {inner.map((a) => (
          <path
            key={a}
            d={petal(66, 92, 14)}
            transform={`rotate(${a} ${C} ${C})`}
            stroke={GOLD}
            strokeOpacity="0.8"
            strokeWidth="1.25"
            strokeLinejoin="round"
            fill={GOLD}
            fillOpacity="0.1"
          />
        ))}
        {innerDots.map((a) => {
          const p = dot(a, 80);
          return (
            <circle key={a} cx={p.x} cy={p.y} r="1.8" fill={CORAL} fillOpacity="0.9" />
          );
        })}
        <circle cx={C} cy={C} r="64" stroke={GOLD} strokeOpacity="0.55" strokeWidth="1" />
      </svg>

      {/* the Om, upright and still */}
      <Image
        src="/art/om.png"
        alt=""
        aria-hidden="true"
        width={566}
        height={441}
        unoptimized
        draggable={false}
        className="absolute top-1/2 left-1/2 h-auto w-[40%] -translate-x-1/2 -translate-y-[52%] drop-shadow-[0_0_14px_rgba(232,101,46,0.35)]"
      />
    </div>
  );
}

import { cn } from "@/lib/utils";
import { a11yProps, type ArtProps } from "./art";

/**
 * Diya lamp illustration (top-3 feature art, design.md §12 #7): a lit clay lamp resting on
 * a leaf, with a soft halo and a few rising sparks. Bigger and richer than `DiyaFlame`
 * (which is the small brand mark). Fixed brand colours; reads on dark or light surfaces.
 * The flame flickers and the halo breathes (CSS, motion-safe only).
 * Props: ArtProps.
 */
export function DiyaLamp({ title, className, ...props }: ArtProps) {
  return (
    <svg
      viewBox="0 0 240 240"
      fill="none"
      className={cn("diya-lamp", className)}
      {...a11yProps(title)}
      {...props}
    >
      <defs>
        <radialGradient id="diya-halo" cx="0.5" cy="0.5" r="0.5">
          <stop offset="0" stopColor="var(--color-gold)" stopOpacity="0.6" />
          <stop offset="0.55" stopColor="var(--color-gold)" stopOpacity="0.14" />
          <stop offset="1" stopColor="var(--color-gold)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="diya-clay" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--color-saffron)" />
          <stop offset="1" stopColor="var(--color-gold-ink)" />
        </linearGradient>
      </defs>

      <circle
        className="diya-halo-glow"
        cx="120"
        cy="100"
        r="112"
        fill="url(#diya-halo)"
      />
      <circle
        cx="120"
        cy="100"
        r="64"
        stroke="var(--color-gold)"
        strokeWidth="1"
        opacity="0.28"
      />
      <circle
        cx="120"
        cy="100"
        r="86"
        stroke="var(--color-gold)"
        strokeWidth="1"
        strokeDasharray="1 8"
        strokeLinecap="round"
        opacity="0.4"
      />

      {/* leaf */}
      <path
        d="M20 184c40-26 160-26 200 0-36 26-164 26-200 0z"
        fill="var(--color-indigo-light)"
        opacity="0.85"
      />
      <path d="M32 184h176" stroke="var(--color-gold)" strokeWidth="1.2" opacity="0.55" />

      {/* lamp */}
      <path
        d="M52 148c0 0 30 8 68 8s68-8 68-8c-2 24-28 38-68 38s-66-14-68-38z"
        fill="url(#diya-clay)"
      />
      <path
        d="M52 148c28 8 108 8 136 0"
        stroke="var(--color-gold-pale)"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      <path
        d="M72 166c14 6 30 8 48 8s34-2 48-8"
        stroke="var(--color-gold-pale)"
        strokeWidth="1.4"
        strokeDasharray="1 7"
        strokeLinecap="round"
        opacity="0.8"
      />
      {/* wick */}
      <path
        d="M120 150v-12"
        stroke="var(--color-indigo-deep)"
        strokeWidth="3"
        strokeLinecap="round"
      />

      {/* flame (flickers via CSS: transform + opacity) */}
      <g className="diya-flame">
        <path
          d="M120 28c9 28 38 48 38 80a38 38 0 0 1-76 0c0-24 17-38 25-62 3 12 8 18 13 18 2-12-1-22 0-36z"
          fill="var(--color-gold)"
        />
        <path
          d="M120 70c5 15 19 25 19 41a19 19 0 0 1-38 0c0-13 9-19 14-32 2 6 5 9 8 9 1-6-1-12-3-18z"
          fill="var(--color-gold-pale)"
        />
      </g>

      {/* sparks */}
      {[
        [64, 62, 2.4],
        [176, 50, 2],
        [194, 96, 1.8],
        [50, 108, 1.8],
        [152, 18, 1.6],
      ].map(([x, y, r], i) => (
        <circle key={i} cx={x} cy={y} r={r} fill="var(--color-gold-pale)" opacity="0.9" />
      ))}
    </svg>
  );
}

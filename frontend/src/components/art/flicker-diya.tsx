import { useId } from "react";
import { cn } from "@/lib/utils";
import { a11yProps, type ArtProps } from "./art";

/**
 * A small lit diya whose flame flickers (transform + opacity, pure CSS) over a softly
 * breathing halo. Fixed brand colours. Used as a hero ornament and beside the how-it-works
 * yantra. Flicker is off under reduced motion (the flame is then simply lit).
 * Props: ArtProps (size it with `className`).
 */
export function FlickerDiya({ title, className, ...props }: ArtProps) {
  const gid = `fd-${useId().replace(/\W/g, "")}`;
  return (
    <svg
      viewBox="0 0 120 130"
      fill="none"
      className={cn("flicker-diya", className)}
      {...a11yProps(title)}
      {...props}
    >
      <defs>
        <radialGradient id={gid}>
          <stop offset="0" stopColor="var(--color-gold)" stopOpacity="0.7" />
          <stop offset="0.5" stopColor="var(--color-gold)" stopOpacity="0.2" />
          <stop offset="1" stopColor="var(--color-gold)" stopOpacity="0" />
        </radialGradient>
      </defs>
      <circle className="diya-halo" cx="60" cy="52" r="58" fill={`url(#${gid})`} />
      <path
        d="M14 86h92c-3 17-21 28-46 28S17 103 14 86z"
        fill="var(--color-saffron)"
        opacity="0.95"
      />
      <path
        d="M14 86c22 6 70 6 92 0"
        stroke="var(--color-gold-pale)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M60 86V74"
        stroke="var(--color-indigo-deep)"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <g className="diya-flame">
        <path
          d="M60 10c8 19 26 33 26 52a26 26 0 0 1-52 0c0-16 12-26 18-42 2 7 5 11 8 11 1-7-1-14 0-21z"
          fill="var(--color-gold)"
        />
        <path
          d="M60 40c4 9 12 15 12 24a12 12 0 0 1-24 0c0-8 6-12 9-19 1 4 3 6 5 6 0-4-1-8-2-11z"
          fill="var(--color-gold-pale)"
        />
      </g>
    </svg>
  );
}

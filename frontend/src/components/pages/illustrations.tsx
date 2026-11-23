import { a11yProps, r2, type ArtProps } from "@/components/art/art";
import { cn } from "@/lib/utils";

/**
 * Custom SVG illustrations for the marketing pages (design.md §12 #7: the key features get
 * drawn art, not generic icons). All use `currentColor` strokes (set `text-gold` /
 * `text-ctx-accent` on the parent) and are decorative unless a `title` is passed.
 */

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
} as const;

/** An arched doorway with a sealed kit waiting on the step: "at your door". */
export function IllusDoor({ title, ...props }: ArtProps) {
  return (
    <svg viewBox="0 0 160 120" {...stroke} {...a11yProps(title)} {...props}>
      <path d="M44 112V54A36 36 0 0 1 116 54V112" />
      <path d="M56 112V56A24 24 0 0 1 104 56V112" opacity={0.6} />
      <path d="M44 112H116" />
      <path d="M62 58c10 16 26 16 36 0" opacity={0.7} />
      {[62, 71, 80, 89, 98].map((x, i) => (
        <path key={x} d={`M${x} ${60 + (i % 2 ? 4 : 2)}v8`} opacity={0.6} />
      ))}
      <g transform="translate(112 84)">
        <rect width="34" height="28" rx="3" fill="currentColor" fillOpacity={0.14} />
        <path d="M0 9H34" opacity={0.6} />
        <rect x="21" y="14" width="9" height="9" rx="1" opacity={0.8} />
        <path d="M24 17h3M24 20h3" opacity={0.7} />
      </g>
      <path d="M12 112H148" opacity={0.5} />
      <path d="M20 100q6-6 12 0M36 106q6-6 12 0" opacity={0.5} strokeDasharray="1 4" />
    </svg>
  );
}

/** A screen with a pandit and a lotus: "by video". */
export function IllusVideo({ title, ...props }: ArtProps) {
  return (
    <svg viewBox="0 0 160 120" {...stroke} {...a11yProps(title)} {...props}>
      <rect
        x="22"
        y="20"
        width="116"
        height="74"
        rx="8"
        fill="currentColor"
        fillOpacity={0.08}
      />
      <path d="M62 104H98M80 94V104" />
      <circle cx="80" cy="50" r="10" fill="currentColor" fillOpacity={0.2} />
      <path d="M58 86C58 70 68 64 80 64s22 6 22 22" />
      <path d="M72 42c4-8 12-8 16 0" opacity={0.7} />
      <g transform="translate(110 74) scale(0.18)" opacity={0.9}>
        <path d="M100 112C86 90 90 60 100 34C110 60 114 90 100 112Z" strokeWidth={6} />
        <path d="M100 112C72 104 58 82 58 64C80 70 94 90 100 112Z" strokeWidth={6} />
        <path d="M100 112C128 104 142 82 142 64C120 70 106 90 100 112Z" strokeWidth={6} />
      </g>
      <path d="M126 12q10 4 14 14M122 4q16 6 22 24" opacity={0.5} />
    </svg>
  );
}

/** A play button inside a mandala ring, with mantra lines: "at your own pace". */
export function IllusRecorded({ title, ...props }: ArtProps) {
  const ticks = Array.from({ length: 24 }, (_, i) => {
    const a = (Math.PI * 2 * i) / 24;
    const r1 = 38;
    const r3 = i % 2 ? 42 : 46;
    return [
      r2(80 + r1 * Math.cos(a)),
      r2(48 + r1 * Math.sin(a)),
      r2(80 + r3 * Math.cos(a)),
      r2(48 + r3 * Math.sin(a)),
    ] as const;
  });
  return (
    <svg viewBox="0 0 160 120" {...stroke} {...a11yProps(title)} {...props}>
      <circle cx="80" cy="48" r="32" fill="currentColor" fillOpacity={0.1} />
      {ticks.map(([x1, y1, x2, y2], i) => (
        <path key={i} d={`M${x1} ${y1}L${x2} ${y2}`} opacity={0.6} />
      ))}
      <path d="M72 36L94 48L72 60Z" fill="currentColor" fillOpacity={0.35} />
      <path d="M30 100H130" opacity={0.35} />
      <path d="M30 100H84" strokeWidth={2.5} />
      <circle cx="84" cy="100" r="4" fill="currentColor" />
      <path d="M36 112H62M70 112H104" opacity={0.45} />
    </svg>
  );
}

/** A shikhara temple silhouette with flags. Used for temples and temple cards. */
export function TempleSilhouette({ title, ...props }: ArtProps) {
  const bands = [196, 176, 158, 142, 128, 116];
  return (
    <svg viewBox="0 0 400 260" {...stroke} {...a11yProps(title)} {...props}>
      {/* main shikhara */}
      <path
        d="M158 190C158 150 176 110 200 56C224 110 242 150 242 190Z"
        fill="currentColor"
        fillOpacity={0.12}
      />
      {bands.map((y, i) => (
        <path key={y} d={`M${164 + i * 3} ${y}H${236 - i * 3}`} opacity={0.5} />
      ))}
      <path d="M200 56V40" />
      <path d="M200 40l14 4-14 5" fill="currentColor" fillOpacity={0.4} />
      <circle cx="200" cy="64" r="5" fill="currentColor" fillOpacity={0.35} />
      {/* sanctum door */}
      <path d="M186 232V204A14 14 0 0 1 214 204V232" opacity={0.8} />
      {/* mandapa on each side */}
      <path d="M96 190L120 150L158 150V190" fill="currentColor" fillOpacity={0.08} />
      <path d="M304 190L280 150L242 150V190" fill="currentColor" fillOpacity={0.08} />
      <path d="M108 170H150M292 170H250" opacity={0.5} />
      {/* small towers */}
      <path d="M62 190C62 168 70 150 82 132C94 150 102 168 102 190Z" opacity={0.7} />
      <path d="M338 190C338 168 330 150 318 132C306 150 298 168 298 190Z" opacity={0.7} />
      <path d="M82 132V122M318 132V122" opacity={0.7} />
      {/* plinth and steps */}
      <path d="M44 190H356" />
      <path d="M60 206H340M84 222H316M108 238H292" opacity={0.55} />
    </svg>
  );
}

/** Scalloped rosette seal with a check: "trust through verification". */
export function IllusSeal({ title, ...props }: ArtProps) {
  const pts = Array.from({ length: 16 }, (_, i) => {
    const a = (Math.PI * 2 * i) / 16;
    const rr = i % 2 ? 40 : 46;
    return `${r2(60 + rr * Math.cos(a))} ${r2(60 + rr * Math.sin(a))}`;
  });
  return (
    <svg viewBox="0 0 120 120" {...stroke} {...a11yProps(title)} {...props}>
      <path d={`M${pts.join("L")}Z`} fill="currentColor" fillOpacity={0.1} />
      <circle cx="60" cy="60" r="30" opacity={0.6} />
      <circle cx="60" cy="60" r="24" opacity={0.35} />
      <path d="M46 61l10 10 19-22" strokeWidth={2.5} />
    </svg>
  );
}

/** A diya in an arched niche: "sacred, not transactional". */
export function IllusNiche({ title, ...props }: ArtProps) {
  return (
    <svg viewBox="0 0 120 120" {...stroke} {...a11yProps(title)} {...props}>
      <path d="M22 112V54A38 38 0 0 1 98 54V112" />
      <path d="M32 112V54A28 28 0 0 1 88 54V112" opacity={0.5} />
      <path d="M12 112H108" />
      <path
        d="M38 98H82C80 106 70 110 60 110S40 106 38 98Z"
        fill="currentColor"
        fillOpacity={0.25}
      />
      <path
        d="M60 52c4 10 14 16 14 28a14 14 0 0 1-28 0c0-9 6-14 9-22 1 4 3 6 5 6 0-4-1-8 0-12z"
        fill="currentColor"
        fillOpacity={0.3}
      />
      <path
        d="M60 70c2 5 7 8 7 13a7 7 0 0 1-14 0c0-4 3-7 5-11 1 2 2 3 2 3z"
        fill="currentColor"
        stroke="none"
        opacity={0.55}
      />
      {[
        [16, 30],
        [104, 38],
        [100, 14],
        [20, 70],
      ].map(([x, y]) => (
        <circle
          key={`${x}-${y}`}
          cx={x}
          cy={y}
          r="1.6"
          fill="currentColor"
          stroke="none"
          opacity={0.5}
        />
      ))}
    </svg>
  );
}

/** A coin that splits: the large part to a temple, a small part to the platform. */
export function IllusSplit({ title, ...props }: ArtProps) {
  return (
    <svg viewBox="0 0 160 120" {...stroke} {...a11yProps(title)} {...props}>
      <circle cx="26" cy="60" r="16" fill="currentColor" fillOpacity={0.2} />
      <path d="M20 54h12M20 60h12M26 54c6 0 6 8 0 8h-4l8 8" opacity={0.8} />
      <path d="M44 60H62" />
      <path d="M62 60C74 60 76 36 92 36H116" strokeWidth={3} />
      <path d="M62 60C74 60 78 82 92 84H108" opacity={0.7} />
      <path d="M112 30l6 6-6 6" strokeWidth={3} />
      <path d="M104 78l6 6-6 6" opacity={0.7} />
      {/* temple */}
      <path
        d="M122 48C122 38 128 30 134 22C140 30 146 38 146 48Z"
        fill="currentColor"
        fillOpacity={0.2}
      />
      <path d="M118 48H150" />
      {/* small coin */}
      <circle cx="132" cy="88" r="7" opacity={0.7} />
    </svg>
  );
}

/** A hand-drawn wobbly underline. Place inside a `relative inline-block` wrapper. */
export function HandUnderline({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 200 12"
      preserveAspectRatio="none"
      className={cn(
        "pointer-events-none absolute inset-x-0 -bottom-2 h-3 w-full",
        className,
      )}
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
    >
      <path
        d="M2 7C30 2 54 10 86 6S140 3 168 7s24 0 30-2"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

/** A hand-drawn strike-through across the vertical middle of its `relative inline-block` parent. */
export function HandStrike({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 200 12"
      preserveAspectRatio="none"
      className={cn(
        "pointer-events-none absolute inset-x-[-4%] top-1/2 h-3 w-[108%] -translate-y-1/2",
        className,
      )}
      fill="none"
      stroke="currentColor"
      strokeWidth={2.25}
      strokeLinecap="round"
    >
      <path d="M2 8C40 3 70 9 108 5S170 4 198 7" vectorEffect="non-scaling-stroke" />
    </svg>
  );
}

/** A tall, slightly wobbly vertical line for timelines. Stretches to its parent's height. */
export function WobblyLine({ className }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 24 400"
      preserveAspectRatio="none"
      className={cn("pointer-events-none h-full w-6", className)}
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeDasharray="2 7"
      strokeLinecap="round"
    >
      <path
        d="M12 0C3 50 21 100 12 150S3 250 12 300S21 350 12 400"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

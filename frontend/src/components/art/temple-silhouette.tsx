import { a11yProps, type ArtProps } from "./art";

const TIERS = [52, 68, 84, 100, 116, 132];

/**
 * Temple silhouette (top-3 feature art, design.md §12 #7): a north-Indian shikhara with an
 * amalaka and kalash, small corner spires, a mandapa porch with a glowing doorway, a flag
 * and steps. The body is drawn in `currentColor`; tier lines, doorway glow and flag use brand
 * gold/saffron so it still reads when the body colour is close to the background.
 * Props: ArtProps. Set the colour with a text-* class.
 */
export function TempleSilhouette({ title, ...props }: ArtProps) {
  return (
    <svg viewBox="0 -14 320 314" fill="none" {...a11yProps(title)} {...props}>
      <defs>
        <linearGradient id="temple-door" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="var(--color-gold-pale)" />
          <stop offset="1" stopColor="var(--color-gold)" />
        </linearGradient>
      </defs>

      <g fill="currentColor">
        {/* main shikhara: a curved, tapering tower */}
        <path d="M160 34C150 54 120 84 112 158h96C200 84 170 54 160 34z" />
        {/* amalaka (ribbed disc) and kalash */}
        <ellipse cx="160" cy="38" rx="17" ry="6" />
        <path d="M160 32c-8-2-10-10-6-14 3-3 9-3 12 0 4 4 2 12-6 14z" />
        {/* shoulders */}
        <rect x="104" y="150" width="112" height="12" rx="2" />
        <rect x="92" y="160" width="136" height="12" rx="2" />
        {/* sanctum body with the doorway cut out */}
        <path
          fillRule="evenodd"
          d="M98 172h124v68H98zM146 240v-36a14 14 0 0 1 28 0v36z"
        />
        {/* corner spires */}
        <path d="M118 150c3-12 6-18 6-30 0 12 4 18 7 30z" />
        <path d="M189 150c3-12 7-18 7-30 0 12 3 18 6 30z" />
        {/* porch (mandapa) wings */}
        <path d="M42 214l50-26v52H42z" />
        <path d="M278 214l-50-26v52h50z" />
        <path d="M30 214h62v-7H30zM228 214h62v-7h-62z" />
        <path d="M60 192c3-9 6-12 8-22 2 10 5 13 8 22z" />
        <path d="M244 192c3-9 6-12 8-22 2 10 5 13 8 22z" />
        {/* plinth and steps */}
        <rect x="24" y="240" width="272" height="14" rx="2" />
        <rect x="12" y="254" width="296" height="16" rx="2" />
        <rect x="0" y="270" width="320" height="18" rx="2" />
      </g>

      {/* tier lines on the tower (gold, quiet) */}
      <g stroke="var(--color-gold)" strokeWidth="1.4" strokeLinecap="round" opacity="0.5">
        {TIERS.map((y) => {
          const half = 6 + ((y - 40) / 118) * 44;
          return <path key={y} d={`M${160 - half} ${y}H${160 + half}`} />;
        })}
      </g>

      {/* glowing doorway */}
      <path
        d="M146 240v-36a14 14 0 0 1 28 0v36z"
        fill="url(#temple-door)"
        opacity="0.95"
      />
      <path
        d="M160 214v26M153 222h14"
        stroke="var(--color-indigo-deep)"
        strokeWidth="1.5"
        opacity="0.35"
      />

      {/* kalash finial and flag */}
      <path
        d="M160 14V-6"
        stroke="var(--color-gold)"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path d="M160 -6l22 6-22 6z" fill="var(--color-saffron)" />
      <circle cx="160" cy="24" r="3" fill="var(--color-gold)" />
    </svg>
  );
}

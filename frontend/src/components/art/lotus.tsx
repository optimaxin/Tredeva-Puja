import { a11yProps, type ArtProps } from "./art";

// [angle, length, half-width, wobble] per petal. Hand-tuned so the outline is not
// perfectly mirrored (a deliberate "hand-drawn" feel, design.md §12 craft touches).
const BACK = [
  [-78, 74, 16, 2],
  [78, 72, 17, -2],
  [-54, 88, 18, -1],
  [54, 90, 17, 2],
] as const;
const FRONT = [
  [-28, 98, 19, 1],
  [28, 100, 19, -2],
  [0, 110, 21, 0],
] as const;

function petalPath(len: number, w: number, wobble: number) {
  const b = 112; // base y
  const tip = b - len;
  return (
    `M100 ${b}C${100 - w - wobble} ${b - len * 0.35} ${100 - w * 0.55 + wobble} ${tip + len * 0.25} ${100 + wobble} ${tip}` +
    `C${100 + w * 0.55 + wobble} ${tip + len * 0.25} ${100 + w - wobble} ${b - len * 0.35} 100 ${b}Z`
  );
}

/**
 * Simplified lotus outline (seven petals in two layers, hand-tuned asymmetry).
 * Wide 200x120 viewBox; sits well as a centre ornament in a Divider, a card corner
 * mark, or next to the footer copyright.
 * Props: ArtProps. Colour via `currentColor`.
 */
export function Lotus({ title, ...props }: ArtProps) {
  return (
    <svg
      viewBox="0 0 200 120"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinejoin="round"
      strokeLinecap="round"
      {...a11yProps(title)}
      {...props}
    >
      <g opacity={0.6}>
        {BACK.map(([angle, len, w, wob]) => (
          <path
            key={angle}
            d={petalPath(len, w, wob)}
            transform={`rotate(${angle} 100 112)`}
            vectorEffect="non-scaling-stroke"
          />
        ))}
      </g>
      {FRONT.map(([angle, len, w, wob]) => (
        <path
          key={angle}
          d={petalPath(len, w, wob)}
          transform={`rotate(${angle} 100 112)`}
          vectorEffect="non-scaling-stroke"
        />
      ))}
      <path d="M100 112V32" opacity={0.5} vectorEffect="non-scaling-stroke" />
      <path
        d="M58 114c14 4 28 6 42 6s30-2 42-6"
        opacity={0.7}
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

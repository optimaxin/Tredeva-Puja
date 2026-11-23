import { a11yProps, r2, type ArtProps } from "./art";

const C = 200; // viewBox centre

/** A pointed petal (lens) between radii r1..r2 pointing up, half-width w. */
function petal(r1: number, r2: number, w: number) {
  const mid = (r1 + r2) / 2;
  return `M${C} ${C - r1}Q${C + w} ${C - mid} ${C} ${C - r2}Q${C - w} ${C - mid} ${C} ${C - r1}Z`;
}

function ring(count: number, d: string) {
  return Array.from({ length: count }, (_, i) => (
    <path key={i} d={d} transform={`rotate(${r2((360 / count) * i)} ${C} ${C})`} />
  ));
}

function polygon(sides: number, r: number, rot = 0) {
  return Array.from({ length: sides }, (_, i) => {
    const t = ((360 / sides) * i + rot - 90) * (Math.PI / 180);
    return `${r2(C + r * Math.cos(t))},${r2(C + r * Math.sin(t))}`;
  }).join(" ");
}

/**
 * Concentric geometric mandala: tick ring, 24 + 16 + 8 petal rings, an eight-pointed
 * star and a bindu. Line work only (never filled), scale-independent 1px strokes.
 * Intended at 4-6% opacity as a section texture, or crisp at full opacity as a spinner.
 *
 * Props: ArtProps (`title?`, any svg prop). Colour via `currentColor`.
 */
export function Mandala({ title, ...props }: ArtProps) {
  return (
    <svg
      viewBox="0 0 400 400"
      fill="none"
      stroke="currentColor"
      strokeWidth={1}
      strokeLinejoin="round"
      strokeLinecap="round"
      vectorEffect="non-scaling-stroke"
      {...a11yProps(title)}
      {...props}
    >
      {[196, 188, 168, 122, 86, 52, 22].map((r) => (
        <circle key={r} cx={C} cy={C} r={r} vectorEffect="non-scaling-stroke" />
      ))}
      <g vectorEffect="non-scaling-stroke">
        {Array.from({ length: 72 }, (_, i) => (
          <line
            key={i}
            x1={C}
            y1={C - 188}
            x2={C}
            y2={C - (i % 6 === 0 ? 176 : 182)}
            transform={`rotate(${i * 5} ${C} ${C})`}
          />
        ))}
      </g>
      <g vectorEffect="non-scaling-stroke">{ring(24, petal(122, 168, 15))}</g>
      <g vectorEffect="non-scaling-stroke">{ring(16, petal(86, 122, 13))}</g>
      <g vectorEffect="non-scaling-stroke">{ring(8, petal(52, 86, 14))}</g>
      <polygon points={polygon(8, 52)} vectorEffect="non-scaling-stroke" />
      <polygon points={polygon(8, 52, 22.5)} vectorEffect="non-scaling-stroke" />
      <circle cx={C} cy={C} r={4} fill="currentColor" stroke="none" />
    </svg>
  );
}

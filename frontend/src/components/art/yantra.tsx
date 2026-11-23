import { a11yProps, r2, type ArtProps } from "./art";

const C = 200;

function triangle(R: number, cy: number, up: boolean) {
  const k = Math.sin(Math.PI / 3);
  const s = up ? 1 : -1;
  return [
    [C, cy - s * R],
    [C + R * k, cy + (s * R) / 2],
    [C - R * k, cy + (s * R) / 2],
  ]
    .map(([x, y]) => `${r2(x)},${r2(y)}`)
    .join(" ");
}

function lotusRing(count: number, r1: number, r2_: number, w: number) {
  const mid = (r1 + r2_) / 2;
  const d = `M${C} ${C - r1}Q${C + w} ${C - mid} ${C} ${C - r2_}Q${C - w} ${C - mid} ${C} ${C - r1}Z`;
  return Array.from({ length: count }, (_, i) => (
    <path key={i} d={d} transform={`rotate(${r2((360 / count) * i)} ${C} ${C})`} />
  ));
}

/**
 * Yantra: a square gated enclosure (bhupura), 16- and 8-petal lotus rings and nine
 * interlocking triangles (four up, five down) around a bindu. A stylised, geometric
 * nod to the Sri Yantra, not a ritual-accurate one.
 * Props: ArtProps. Use as a divider ornament or low-opacity section texture.
 */
export function Yantra({ title, ...props }: ArtProps) {
  const gate = 22; // half-width of the gate openings
  return (
    <svg
      viewBox="0 0 400 400"
      fill="none"
      stroke="currentColor"
      strokeWidth={1}
      strokeLinejoin="round"
      strokeLinecap="round"
      {...a11yProps(title)}
      {...props}
    >
      {/* bhupura: outer and inner squares with a gate in the middle of each side */}
      {[188, 172].map((h) => (
        <path
          key={h}
          vectorEffect="non-scaling-stroke"
          d={`M${C - gate} ${C - h}H${C - h}V${C - gate}M${C - h} ${C + gate}V${C + h}H${C - gate}M${C + gate} ${C + h}H${C + h}V${C + gate}M${C + h} ${C - gate}V${C - h}H${C + gate}`}
        />
      ))}
      <circle cx={C} cy={C} r={158} vectorEffect="non-scaling-stroke" />
      <g vectorEffect="non-scaling-stroke">{lotusRing(16, 118, 156, 13)}</g>
      <circle cx={C} cy={C} r={118} vectorEffect="non-scaling-stroke" />
      <g vectorEffect="non-scaling-stroke">{lotusRing(8, 92, 118, 14)}</g>
      <circle cx={C} cy={C} r={92} vectorEffect="non-scaling-stroke" />
      <g vectorEffect="non-scaling-stroke">
        {[88, 70, 52, 36].map((R, i) => (
          <polygon key={`u${i}`} points={triangle(R, C + 10 - i * 5, true)} />
        ))}
        {[84, 66, 50, 34, 20].map((R, i) => (
          <polygon key={`d${i}`} points={triangle(R, C - 6 + i * 5, false)} />
        ))}
      </g>
      <circle cx={C} cy={C} r={3.5} fill="currentColor" stroke="none" />
    </svg>
  );
}

import { a11yProps, type ArtProps } from "./art";

/**
 * Om (ॐ) as a SUBTLE watermark only (design.md §6): never prominent, 4-6% opacity.
 * Drawn from the Tiro Devanagari Sanskrit glyph (loaded globally) so the letterform is
 * authentic rather than a hand-traced approximation.
 * Props: ArtProps. Colour via `currentColor`; keep opacity <= 0.06 via a class.
 */
export function OmWatermark({ title, ...props }: ArtProps) {
  return (
    <svg viewBox="0 0 200 200" {...a11yProps(title)} {...props}>
      <text
        x="100"
        y="150"
        textAnchor="middle"
        fontSize="170"
        fill="currentColor"
        style={{
          fontFamily: "var(--font-tiro), var(--font-noto-deva), serif",
          fontWeight: 400,
        }}
      >
        ॐ
      </text>
    </svg>
  );
}

import { a11yProps, type ArtProps } from "./art";

export interface DiyaFlameProps extends ArtProps {
  /** Draw the small lamp bowl under the flame. Default true. */
  lamp?: boolean;
}

/**
 * Diya flame: a two-tone teardrop (gold outer, pale inner) over an optional lamp bowl.
 * Fixed brand colours (it is the brand's signature spark), so it needs no text colour.
 * Props: `lamp?`, plus ArtProps.
 */
export function DiyaFlame({ title, lamp = true, ...props }: DiyaFlameProps) {
  return (
    <svg viewBox="0 0 80 104" {...a11yProps(title)} {...props}>
      <path
        d="M40 4c5 17 24 30 24 52a24 24 0 0 1-48 0c0-15 11-24 16-39 2 7 5 11 8 11 1-7-1-14 0-24z"
        fill="var(--color-gold)"
      />
      <path
        d="M40 34c3 9 12 15 12 25a12 12 0 0 1-24 0c0-8 6-12 9-20 1 4 3 6 5 6 0-4-1-7-2-11z"
        fill="var(--color-gold-pale)"
      />
      {lamp ? (
        <path
          d="M6 84h68c-2 12-15 20-34 20S8 96 6 84z"
          fill="var(--color-gold)"
          opacity={0.9}
        />
      ) : null}
    </svg>
  );
}

import { BRAND_NAME, splitBrandName } from "@/lib/brand";
import { cn } from "@/lib/utils";

/** Logo mark: a diya flame rising from three lotus petals. Brand colours, no props needed. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 48 48"
      aria-hidden="true"
      focusable="false"
      className={cn("size-9 shrink-0", className)}
    >
      <path
        d="M24 3c3 8 11 14 11 24a11 11 0 0 1-22 0c0-7 5-11 7-18 1 3 3 5 4 5 1-3 0-7 0-11z"
        fill="var(--color-gold)"
      />
      <path
        d="M24 20c2 4 6 7 6 12a6 6 0 0 1-12 0c0-4 3-6 4-10 1 2 1 3 2 3z"
        fill="var(--color-gold-pale)"
      />
      <g
        fill="none"
        stroke="var(--color-gold)"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <path d="M24 46c-7-2-10-6-10-9 4 0 8 3 10 9z" />
        <path d="M24 46c7-2 10-6 10-9-4 0-8 3-10 9z" />
        <path d="M24 46c-2-5-2-8 0-10 2 2 2 5 0 10z" />
      </g>
    </svg>
  );
}

export interface WordmarkProps {
  /** "dark": gold on a dark surface (design.md: wordmark in gold). "light": indigo + gold-ink. */
  tone?: "dark" | "light";
  className?: string;
}

/**
 * Wordmark: BRAND_NAME (src/lib/brand.ts) in Cormorant Garamond, always Latin script
 * (lang="en") even on Hindi pages.
 */
export function Wordmark({ tone = "dark", className }: WordmarkProps) {
  const { lead, accent } = splitBrandName(BRAND_NAME);
  return (
    <span
      lang="en"
      className={cn(
        "font-brand text-[1.625rem] leading-none font-semibold tracking-[0.02em] whitespace-nowrap md:max-lg:text-[1.375rem]",
        tone === "dark" ? "text-gold" : "text-indigo",
        className,
      )}
    >
      {lead}
      {accent ? (
        <>
          {" "}
          <span className={tone === "dark" ? "text-gold-light" : "text-gold-ink"}>
            {accent}
          </span>
        </>
      ) : null}
    </span>
  );
}

/** Mark + wordmark lockup. Props: `tone`, `className`, `markClassName`. */
export function Logo({
  tone = "dark",
  className,
  markClassName,
  wordmarkClassName,
}: WordmarkProps & { markClassName?: string; wordmarkClassName?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <BrandMark className={markClassName} />
      <Wordmark tone={tone} className={wordmarkClassName} />
    </span>
  );
}

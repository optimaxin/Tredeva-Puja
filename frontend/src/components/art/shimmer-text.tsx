import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface ShimmerTextProps {
  children: string;
  className?: string;
  /** Extra wrapper content that must not be duplicated (e.g. an underline). */
  after?: ReactNode;
}

/**
 * A slow highlight sweep across gold text, built from transform only: a narrow window slides
 * across the text while a copy of the text inside it slides the opposite way, so the pale
 * copy stays still on the page and is only revealed under the moving window. The base text
 * is the real, selectable text; the copy is generated content (CSS ::before from data-text), so it is never part of the page text, and it only exists under
 * prefers-reduced-motion: no-preference (it is display:none otherwise). Single line only.
 * Colour comes from the surrounding text colour; the highlight is gold-pale.
 */
export function ShimmerText({ children, className, after }: ShimmerTextProps) {
  return (
    <span className={cn("shimmer-text", className)}>
      {children}
      <span aria-hidden="true" className="shimmer-win">
        <span className="shimmer-copy" data-text={children} />
      </span>
      {after}
    </span>
  );
}

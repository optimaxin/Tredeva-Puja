import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

export interface TrustItem {
  /** Icon (lucide, or a custom SVG). 48px in the hero trust bar, 24px elsewhere. */
  icon: ReactNode;
  label: string;
  /** Optional second line. */
  detail?: string;
}

export interface TrustBadgeProps extends TrustItem {
  className?: string;
}

/** One trust point: gold icon + label (+ detail). Inherits text colour from its surface. */
export function TrustBadge({ icon, label, detail, className }: TrustBadgeProps) {
  return (
    <div className={cn("flex items-center gap-4", className)}>
      <span className="inline-flex shrink-0 text-ctx-accent [&_svg]:size-8 [&_svg]:stroke-[1.5] md:[&_svg]:size-10">
        {icon}
      </span>
      <span className="flex flex-col">
        <span
          className="type-body-sm font-medium text-ctx-heading"
          style={{ fontFamily: "var(--font-ui)" }}
        >
          {label}
        </span>
        {detail ? <span className="type-body-sm text-ctx-muted">{detail}</span> : null}
      </span>
    </div>
  );
}

export interface TrustBarProps {
  items: TrustItem[];
  /**
   * glass : frosted panel for dark sections (blur 16px, 6% fill, 10% border, radius 16).
   * cream : cream strip for light sections.
   */
  tone?: "glass" | "cream";
  /** Accessible name for the list. */
  label?: string;
  className?: string;
}

/**
 * Trust bar (design.md §5.2 / §5.5). On narrow screens items scroll horizontally
 * (snap) instead of wrapping. Pass real, verifiable claims only.
 */
export function TrustBar({ items, tone = "glass", label, className }: TrustBarProps) {
  const glass = tone === "glass";
  return (
    <div
      className={cn(
        glass
          ? "surface-dark border border-dark-border bg-dark-surface-elevated backdrop-blur-[16px]"
          : "surface-light bg-cream",
        "rounded-lg px-6 py-5 md:px-8",
        className,
      )}
    >
      <ul
        aria-label={label}
        className="flex snap-x gap-8 overflow-x-auto md:grid md:snap-none md:auto-cols-fr md:grid-flow-col md:gap-0 md:overflow-visible [&::-webkit-scrollbar]:hidden"
      >
        {items.map((item, i) => (
          <li
            key={item.label}
            className={cn(
              "shrink-0 snap-start md:shrink md:px-6 md:first:pl-0 md:last:pr-0",
              i > 0 && "md:border-l md:border-ctx-line",
            )}
          >
            <TrustBadge {...item} />
          </li>
        ))}
      </ul>
    </div>
  );
}

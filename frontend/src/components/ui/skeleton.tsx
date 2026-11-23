import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

export interface SkeletonProps extends ComponentProps<"div"> {
  /** Force the dark treatment (inside a <Section variant="dark"> it is automatic). */
  tone?: "light" | "dark";
}

/**
 * Loading placeholder (design.md §7): cream base with an ivory shimmer sweeping across
 * (transform only; static under reduced motion). Size it with className, e.g. "h-6 w-40".
 * Hidden from assistive tech: announce loading state elsewhere (aria-busy on the region).
 */
export function Skeleton({ tone, className, ...props }: SkeletonProps) {
  return (
    <div
      aria-hidden="true"
      data-tone={tone}
      className={cn("skeleton rounded-md", className)}
      {...props}
    />
  );
}

/** A paragraph-shaped stack of skeleton lines; the last one is shorter. */
export function SkeletonText({
  lines = 3,
  className,
}: {
  lines?: number;
  className?: string;
}) {
  return (
    <div aria-hidden="true" className={cn("flex flex-col gap-3", className)}>
      {Array.from({ length: lines }, (_, i) => (
        <Skeleton key={i} className={cn("h-4", i === lines - 1 ? "w-2/3" : "w-full")} />
      ))}
    </div>
  );
}

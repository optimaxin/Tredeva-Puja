import type { ComponentProps, ElementType } from "react";
import { cn } from "@/lib/utils";

export interface EyebrowProps extends ComponentProps<"p"> {
  as?: ElementType;
  /** Draw a short hand-set rule before the label. */
  rule?: boolean;
}

/**
 * Section label (design.md §3): 14px / 600 / 3px tracking / uppercase, saffron on dark
 * surfaces and saffron-ink on light ones (picked automatically from the surrounding
 * <Section>). In Hindi it drops uppercase + tracking and grows to 16px.
 */
export function Eyebrow({
  as: Tag = "p",
  rule = false,
  className,
  children,
  ...props
}: EyebrowProps) {
  return (
    <Tag
      className={cn(
        "inline-flex items-center gap-3 type-eyebrow text-ctx-eyebrow",
        className,
      )}
      {...props}
    >
      {rule ? (
        <span aria-hidden="true" className="h-px w-8 bg-current opacity-70" />
      ) : null}
      {children}
    </Tag>
  );
}

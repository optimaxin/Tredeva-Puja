import { cva, type VariantProps } from "class-variance-authority";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "type-label inline-flex items-center gap-1.5 rounded-pill border px-3 py-1 whitespace-nowrap [&_svg]:size-4",
  {
    variants: {
      variant: {
        /** Gold tint. Reads gold on dark, gold-ink on light. */
        gold: "border-gold/40 bg-gold/15 text-ctx-accent",
        /** Energy accent: "New", notifications, urgency. Use sparingly. */
        saffron: "border-transparent bg-saffron text-indigo-deep font-semibold",
        /** Verified / completed. Light surfaces. */
        success: "border-success/30 bg-success/10 text-success-ink",
        warning: "border-warning/40 bg-warning/10 text-warning-ink",
        error: "border-error/30 bg-error/10 text-error-ink",
        /** Quiet outline that follows the surface. */
        neutral: "border-ctx-line bg-transparent text-ctx-body",
        /** Frosted, for sitting on photos or dark sections. */
        glass:
          "border-dark-border bg-dark-surface-elevated text-on-dark backdrop-blur-[8px]",
      },
    },
    defaultVariants: { variant: "gold" },
  },
);

export interface BadgeProps
  extends ComponentProps<"span">, VariantProps<typeof badgeVariants> {}

/** Small static status label ("Verified", "New", "Coming soon"). */
export function Badge({ variant, className, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}

export interface PillProps extends Omit<ComponentProps<"button">, "type"> {
  /** Selected state (aria-pressed). Solid fill: gold on dark, indigo on light. */
  selected?: boolean;
  /** Render a non-interactive <span> (e.g. specialisation tags). Default: a button. */
  static?: boolean;
}

/** Tag / chip / slot pill (specialisations, time slots, filters). 44px tall when interactive. */
export function Pill({
  selected = false,
  static: isStatic = false,
  className,
  children,
  ...props
}: PillProps) {
  const base = cn(
    "type-label inline-flex items-center justify-center rounded-pill border px-4 transition-[background-color,color,border-color] duration-200 ease-in-out",
    selected
      ? "border-transparent bg-ctx-solid text-ctx-solid-fg"
      : "border-ctx-line text-ctx-heading",
    className,
  );
  if (isStatic) {
    return <span className={cn(base, "min-h-8 py-1")}>{children}</span>;
  }
  return (
    <button
      type="button"
      aria-pressed={selected}
      className={cn(base, "min-h-11 cursor-pointer hover:border-ctx-accent")}
      {...props}
    >
      {children}
    </button>
  );
}

export { badgeVariants };

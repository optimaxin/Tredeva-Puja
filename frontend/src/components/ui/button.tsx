import { cva, type VariantProps } from "class-variance-authority";
import { ArrowRightIcon } from "lucide-react";
import { Slot } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "@/lib/utils";

/**
 * Button styles (design.md §5.3). Use `buttonVariants()` to style a Link/anchor, or
 * `<Button asChild><Link/></Button>`.
 *
 * variant
 *   primary          gold pill, indigo-deep text, gold glow, shimmer sweep on hover. DARK surfaces
 *                    (and fine as the single hero CTA anywhere).
 *   secondary        gold outline, gold text. DARK surfaces only.
 *   primary-light    indigo pill, warm-white text. LIGHT surfaces.
 *   secondary-light  indigo outline + text. LIGHT surfaces.
 *   ghost            borderless, reads the surface (--ctx-*) for its colour.
 *   link             text link with underline on hover; pair with `arrow`.
 * size
 *   sm 44px, md 48px (default), lg 56px (design primary; thumb-friendly on mobile), icon 44x44.
 */
const buttonVariants = cva(
  [
    "inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 rounded-pill text-center font-ui leading-tight font-semibold select-none",
    "transition-[transform,background-color,box-shadow,border-color,color] duration-300 ease-in-out",
    "disabled:pointer-events-none disabled:opacity-50 aria-disabled:pointer-events-none aria-disabled:opacity-50",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0",
  ],
  {
    variants: {
      variant: {
        primary: [
          "btn-sheen border-2 border-transparent bg-gold text-indigo-deep shadow-gold",
          "hover:bg-grad-gold hover:shadow-gold-lg active:shadow-gold-sm",
          "motion-safe:hover:-translate-y-0.5 motion-safe:active:translate-y-0",
        ],
        secondary: [
          "border-2 border-gold bg-transparent text-gold",
          "hover:border-gold-light hover:bg-gold/10",
        ],
        "primary-light": [
          "border-2 border-transparent bg-indigo text-warm-white shadow-md",
          "hover:bg-indigo-light hover:shadow-lg",
          "motion-safe:hover:-translate-y-0.5 motion-safe:active:translate-y-0",
        ],
        "secondary-light": [
          "border-2 border-indigo bg-transparent text-indigo",
          "hover:bg-indigo/5",
        ],
        ghost: [
          "border-2 border-transparent bg-transparent text-ctx-heading",
          "hover:bg-ctx-line hover:text-ctx-heading",
        ],
        link: [
          "group/link min-h-11 rounded-none border-0 px-0 text-ctx-heading underline-offset-[6px] hover:underline",
        ],
      },
      size: {
        sm: "min-h-11 px-5 text-base",
        md: "min-h-12 px-8 text-base",
        lg: "min-h-14 px-10 text-lg",
        icon: "size-11 p-0",
      },
      fullWidthMobile: {
        true: "w-full sm:w-auto",
        false: "",
      },
    },
    compoundVariants: [{ variant: "link", className: "px-0 min-h-11" }],
    defaultVariants: { variant: "primary", size: "md", fullWidthMobile: false },
  },
);

type ButtonProps = ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    /** Render the single child (e.g. a next-intl <Link>) with button styles. `loading` is ignored. */
    asChild?: boolean;
    /** Shows a spinner, sets aria-busy and disables the button. */
    loading?: boolean;
    /** Screen-reader text announced while loading (e.g. t("common.loading")). */
    loadingLabel?: string;
    /** Append a right arrow that nudges on hover (nice with variant="link"). */
    arrow?: boolean;
  };

function Spinner() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden="true"
      className="size-5 motion-safe:animate-spin"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
    >
      <circle cx="12" cy="12" r="9" opacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" />
    </svg>
  );
}

function Button({
  className,
  variant,
  size,
  fullWidthMobile,
  asChild = false,
  loading = false,
  loadingLabel,
  arrow = false,
  disabled,
  children,
  type,
  ...props
}: ButtonProps) {
  const classes = cn(buttonVariants({ variant, size, fullWidthMobile }), className);

  if (asChild) {
    return (
      <Slot.Root
        data-slot="button"
        data-variant={variant ?? "primary"}
        className={classes}
        {...props}
      >
        {children}
      </Slot.Root>
    );
  }

  return (
    <button
      data-slot="button"
      data-variant={variant ?? "primary"}
      type={type ?? "button"}
      className={classes}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      {...props}
    >
      {loading ? <Spinner /> : null}
      {children}
      {arrow && !loading ? (
        <ArrowRightIcon
          aria-hidden="true"
          className="size-[1.1em] transition-transform duration-300 motion-safe:group-hover/link:translate-x-1"
        />
      ) : null}
      {loading && loadingLabel ? <span className="sr-only">{loadingLabel}</span> : null}
    </button>
  );
}

export { Button, buttonVariants };
export type { ButtonProps };

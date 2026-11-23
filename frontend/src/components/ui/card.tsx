import Image from "next/image";
import type { ComponentProps, ElementType, ReactNode } from "react";
import { GrainTexture, Mandala } from "@/components/art";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";

export interface CardProps extends ComponentProps<"div"> {
  as?: ElementType;
  /**
   * plain  : warm-white card for light sections (barely-there border + soft shadow).
   * cream  : cream card, for use on a warm-white / ivory section needing quiet contrast.
   * dark   : "feature-card-dark" frosted glass for dark sections. Sets the dark surface
   *          context, so Eyebrow/SectionHeading/Input inside adapt.
   */
  variant?: "plain" | "cream" | "dark";
  /** Lift 4px on hover with a gold glow trace along the top edge (cards that are links or clickable). */
  interactive?: boolean;
  /** Slightly rotated "pinned" card (craft touch; use once per page). */
  tilt?: "left" | "right";
  /** Remove the internal padding (for edge-to-edge media). */
  flush?: boolean;
}

const variantClass = {
  plain:
    "surface-light bg-warm-white border border-ink/[0.06] shadow-card text-ink hover:shadow-card-hover",
  cream: "surface-light bg-cream border border-ink/[0.06] text-ink",
  dark: "surface-dark bg-dark-surface-elevated border border-dark-border backdrop-blur-[8px] text-on-dark hover:bg-[rgb(255_255_255/0.09)] hover:border-gold/30",
} as const;

/** Base card. Radius 16px, padding 24 (mobile) / 32 (desktop), 40 for `dark`. */
export function Card({
  as: Tag = "div",
  variant = "plain",
  interactive = false,
  tilt,
  flush = false,
  className,
  ...props
}: CardProps) {
  return (
    <Tag
      className={cn(
        "relative rounded-lg",
        variantClass[variant],
        !flush && (variant === "dark" ? "p-card md:p-10" : "p-card"),
        "transition-[transform,box-shadow,background-color,border-color] duration-300 ease-in-out",
        interactive && "card-trace motion-safe:hover:-translate-y-1",
        tilt === "left" && "-rotate-2",
        tilt === "right" && "rotate-2",
        className,
      )}
      {...props}
    />
  );
}

export interface FeatureCardProps extends Omit<CardProps, "variant" | "title"> {
  /** Icon or custom SVG (32px in the dark feature card). Rendered in gold. */
  icon?: ReactNode;
  title: ReactNode;
  /** Heading tag. Default h3. */
  titleAs?: "h2" | "h3" | "h4";
  children?: ReactNode;
}

/** Frosted-glass feature card for dark sections (design.md §5.4): icon, H3, body. */
export function FeatureCard({
  icon,
  title,
  titleAs: H = "h3",
  children,
  className,
  ...props
}: FeatureCardProps) {
  return (
    <Card
      variant="dark"
      interactive
      className={cn("flex flex-col gap-4", className)}
      {...props}
    >
      {icon ? (
        <span className="inline-flex size-12 items-center justify-center rounded-pill border border-gold/30 text-gold [&_svg]:size-8 [&_svg]:stroke-[1.5]">
          {icon}
        </span>
      ) : null}
      <H className="type-h3 text-ctx-heading">{title}</H>
      {children ? <div className="type-body text-ctx-body">{children}</div> : null}
    </Card>
  );
}

export interface ServiceCardProps {
  title: string;
  description?: string;
  /** Ceremony photo. Omit to get a geometric indigo placeholder (never a stock image). */
  imageSrc?: string;
  /** Alt text for the photo. Use "" if purely decorative. */
  imageAlt?: string;
  /**
   * Custom artwork for the 16:9 area (e.g. a drawn SVG scene) instead of a photo or the
   * geometric placeholder. Rendered on the indigo hero ground with grain; decorative.
   */
  media?: ReactNode;
  /** Overlaid category badge (bottom-left of the image, on a scrim). */
  badge?: ReactNode;
  /** Small muted row, e.g. duration and rating. Pass real data only. */
  meta?: ReactNode;
  /** Price already formatted for the locale, e.g. "₹2,499". Shown in Cormorant. */
  price?: string;
  /** Small muted line under the price, e.g. "incl. samagri". */
  priceNote?: string;
  /** Call to action, usually <Button size="sm" variant="primary-light">. */
  action?: ReactNode;
  /** Makes the whole card a link (locale-aware). The title becomes the link. */
  href?: string;
  /** Heading tag for the title. Default h3. */
  titleAs?: "h2" | "h3" | "h4";
  className?: string;
}

/**
 * Puja service card (design.md §5.4): 16:9 image with scrim, H3 title, description, meta,
 * price (Cormorant 28px, gold-ink on light) and a CTA. Data props only; nothing is invented.
 */
export function ServiceCard({
  title,
  description,
  imageSrc,
  imageAlt = "",
  media,
  badge,
  meta,
  price,
  priceNote,
  action,
  href,
  titleAs: H = "h3",
  className,
}: ServiceCardProps) {
  const titleNode = href ? (
    <Link
      href={href}
      className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-offset-4"
    >
      {title}
    </Link>
  ) : (
    title
  );
  return (
    <Card
      variant="plain"
      flush
      interactive
      className={cn("flex flex-col overflow-hidden", className)}
    >
      <div className="relative aspect-video overflow-hidden bg-indigo">
        {imageSrc ? (
          <Image
            src={imageSrc}
            alt={imageAlt}
            fill
            sizes="(min-width: 1024px) 33vw, (min-width: 768px) 50vw, 100vw"
            className="object-cover"
          />
        ) : (
          <div aria-hidden="true" className="absolute inset-0 bg-grad-hero">
            <Mandala className="absolute top-1/2 left-1/2 size-[140%] -translate-x-1/2 -translate-y-1/2 text-gold opacity-[0.18]" />
            {media ? (
              <div className="absolute inset-0 flex items-center justify-center text-gold">
                {media}
              </div>
            ) : null}
            <GrainTexture opacity={0.04} />
          </div>
        )}
        <div
          aria-hidden="true"
          className="absolute inset-x-0 bottom-0 h-1/2 bg-gradient-to-t from-indigo-deep/70 to-transparent"
        />
        {badge ? <div className="absolute bottom-3 left-3 z-10">{badge}</div> : null}
      </div>
      <div className="flex flex-1 flex-col gap-3 p-6">
        <H className="type-h3 text-ctx-heading">{titleNode}</H>
        {description ? <p className="type-body-sm text-ctx-body">{description}</p> : null}
        {meta ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 type-body-sm text-ctx-muted">
            {meta}
          </div>
        ) : null}
        {price || action ? (
          <div className="mt-auto flex items-end justify-between gap-4 pt-3">
            <div>
              {price ? (
                <p className="type-numeral text-[1.75rem] text-ctx-accent">{price}</p>
              ) : null}
              {priceNote ? (
                <p className="type-body-sm text-ctx-muted">{priceNote}</p>
              ) : null}
            </div>
            {action ? <div className="relative z-10">{action}</div> : null}
          </div>
        ) : null}
      </div>
    </Card>
  );
}

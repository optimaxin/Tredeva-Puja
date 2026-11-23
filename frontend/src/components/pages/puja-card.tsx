import type { ReactNode } from "react";
import { ArrowRightIcon, ClockIcon, StarIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { GrainTexture, Mandala } from "@/components/art";
import { Badge } from "@/components/ui/badge";
import { Card, ServiceCard } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { cn } from "@/lib/utils";
import { PujaScene } from "./puja-scene";
import type { CatalogueItem } from "./puja-types";

export type PujaCardEmphasis = "standard" | "feature" | "dark";

function Meta({ item, tone }: { item: CatalogueItem; tone: "light" | "dark" }) {
  const t = useTranslations("pages.pujas.card");
  return (
    <>
      <span className="inline-flex items-center gap-1.5">
        <ClockIcon aria-hidden="true" className="size-4" />
        {item.duration}
      </span>
      <span className="inline-flex items-center gap-1.5">
        <StarIcon
          aria-hidden="true"
          className={cn(
            "size-4",
            tone === "dark" ? "fill-gold text-gold" : "fill-gold-ink text-gold-ink",
          )}
        />
        {t("ratingMeta", { rating: item.rating, count: item.reviewCount })}
      </span>
    </>
  );
}

function ArrowDot({ tone }: { tone: "light" | "dark" }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-11 items-center justify-center rounded-pill border",
        tone === "dark" ? "border-gold/50 text-gold" : "border-indigo/30 text-indigo",
      )}
    >
      <ArrowRightIcon className="size-5" />
    </span>
  );
}

/** Scene on the indigo hero ground, used by the feature and dark cards. */
function SceneGround({
  item,
  className,
  children,
}: {
  item: CatalogueItem;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div
      aria-hidden="true"
      className={cn("relative overflow-hidden bg-grad-hero", className)}
    >
      <Mandala className="absolute top-1/2 left-1/2 size-[150%] -translate-x-1/2 -translate-y-1/2 text-gold opacity-[0.16]" />
      <div className="absolute inset-0 flex items-center justify-center p-4 text-gold">
        <PujaScene motif={item.motif} className="h-full w-full max-w-[26rem]" />
      </div>
      <GrainTexture opacity={0.04} />
      {children}
    </div>
  );
}

/**
 * One puja card. Three deliberate emphases (design.md §12 #4): the standard ServiceCard,
 * a wide "feature" card with a large scene beside the text, and a dark indigo card that
 * breaks the light rhythm of the grid.
 */
export function PujaCard({
  item,
  categoryLabel,
  emphasis = "standard",
  featuredLabel,
  detailsLabel,
  inclLabel,
  headingAs = "h3",
}: {
  item: CatalogueItem;
  categoryLabel: string;
  emphasis?: PujaCardEmphasis;
  featuredLabel?: string;
  detailsLabel: string;
  inclLabel: string;
  headingAs?: "h2" | "h3";
}) {
  const href = `/pujas/${item.slug}`;
  const H = headingAs;

  if (emphasis === "standard") {
    return (
      <ServiceCard
        title={item.name}
        titleAs={headingAs}
        description={item.summary}
        href={href}
        media={<PujaScene motif={item.motif} className="h-full w-full p-2" />}
        badge={<Badge variant="glass">{categoryLabel}</Badge>}
        meta={<Meta item={item} tone="light" />}
        price={item.price}
        priceNote={inclLabel}
        action={<ArrowDot tone="light" />}
        className="h-full"
      />
    );
  }

  if (emphasis === "feature") {
    return (
      <Card
        variant="plain"
        flush
        interactive
        className="grid h-full overflow-hidden md:grid-cols-[1.15fr_1fr]"
      >
        <SceneGround item={item} className="min-h-64 md:min-h-full">
          <div className="absolute bottom-4 left-4 z-10">
            <Badge variant="glass">{categoryLabel}</Badge>
          </div>
        </SceneGround>
        <div className="flex flex-col gap-4 p-7 md:p-9">
          {featuredLabel ? (
            <Badge variant="saffron" className="self-start">
              {featuredLabel}
            </Badge>
          ) : null}
          <H className="type-h3 text-ctx-heading md:text-[2.25rem] md:leading-[1.1]">
            <Link
              href={href}
              className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-offset-4"
            >
              {item.name}
            </Link>
          </H>
          <p className="type-body text-ctx-body">{item.summary}</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 type-body-sm text-ctx-muted">
            <Meta item={item} tone="light" />
          </div>
          <div className="mt-auto flex items-end justify-between gap-4 pt-4">
            <div>
              <p className="type-numeral text-[2.25rem] text-ctx-accent">{item.price}</p>
              <p className="type-body-sm text-ctx-muted">{inclLabel}</p>
            </div>
            <span className="inline-flex min-h-11 items-center gap-2 type-label text-ctx-heading">
              {detailsLabel}
              <ArrowDot tone="light" />
            </span>
          </div>
        </div>
      </Card>
    );
  }

  // dark
  return (
    <Card
      variant="dark"
      flush
      interactive
      className="flex h-full flex-col overflow-hidden border-transparent bg-indigo-deep hover:bg-indigo-deep"
    >
      <SceneGround item={item} className="aspect-video">
        <div className="absolute bottom-3 left-3 z-10">
          <Badge variant="glass">{categoryLabel}</Badge>
        </div>
      </SceneGround>
      <div className="flex flex-1 flex-col gap-3 p-6">
        <H className="type-h3 text-ctx-heading">
          <Link
            href={href}
            className="after:absolute after:inset-0 after:content-[''] focus-visible:outline-offset-4"
          >
            {item.name}
          </Link>
        </H>
        <p className="type-body-sm text-ctx-body">{item.summary}</p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 type-body-sm text-ctx-muted">
          <Meta item={item} tone="dark" />
        </div>
        <div className="mt-auto flex items-end justify-between gap-4 pt-3">
          <div>
            <p className="type-numeral text-[1.75rem] text-ctx-accent">{item.price}</p>
            <p className="type-body-sm text-ctx-muted">{inclLabel}</p>
          </div>
          <ArrowDot tone="dark" />
        </div>
      </div>
    </Card>
  );
}

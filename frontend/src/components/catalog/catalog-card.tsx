import { ClockIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@/components/ui/badge";
import { ServiceCard } from "@/components/ui/card";
import { PujaScene } from "@/components/pages/puja-scene";
import {
  formatDuration,
  formatPaise,
  motifFor,
  primaryMode,
  pujaName,
  pujaShort,
} from "@/lib/catalog/format";
import type { PujaSummary } from "@/lib/catalog/types";

/** One published puja as a card. Price and duration are shown only when they exist. */
export function CatalogCard({
  puja,
  headingAs = "h2",
}: {
  puja: PujaSummary;
  headingAs?: "h2" | "h3";
}) {
  const locale = useLocale();
  const t = useTranslations("catalog");
  const mode = primaryMode(puja.modes);
  return (
    <ServiceCard
      title={pujaName(puja, locale)}
      titleAs={headingAs}
      description={pujaShort(puja, locale)}
      href={`/pujas/${puja.slug}`}
      imageSrc={puja.imageUrl ?? undefined}
      media={<PujaScene motif={motifFor(puja.slug)} className="h-full w-full p-2" />}
      badge={
        puja.category ? (
          <Badge variant="glass">{pujaName(puja.category, locale)}</Badge>
        ) : null
      }
      meta={
        mode ? (
          <span className="inline-flex items-center gap-1.5">
            <ClockIcon aria-hidden="true" className="size-4" />
            {formatDuration(mode.durationMinutes, locale)}
          </span>
        ) : null
      }
      price={
        puja.fromPricePaise !== null
          ? t("card.from", { price: formatPaise(puja.fromPricePaise, locale) })
          : undefined
      }
      className="h-full"
    />
  );
}

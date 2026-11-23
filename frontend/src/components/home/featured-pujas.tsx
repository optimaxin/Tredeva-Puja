import { ClockIcon, StarIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ServiceCard } from "@/components/ui/card";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import { Link } from "@/i18n/navigation";
import type { HomeSample } from "@/content/sample/home";
import { PujaScroller } from "./puja-scroller";
import { SampleTag } from "./sample-tag";

/**
 * Featured pujas (design.md §8.1 #6). SAMPLE ONLY: names, prices, ratings and durations are
 * invented, and the block carries a "Sample content" tag. The first card is wider so the row
 * is not five identical tiles.
 */
export function FeaturedPujas({ sample }: { sample: HomeSample["featured"] }) {
  const t = useTranslations("home.featured");
  const locale = useLocale();
  const rupee = new Intl.NumberFormat(locale === "hi" ? "hi-IN" : "en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0,
  });

  return (
    <Section
      id="featured"
      variant="ivory"
      noise
      aria-labelledby="featured-title"
      data-sample="featured"
    >
      <PujaScroller
        prevLabel={t("prev")}
        nextLabel={t("next")}
        regionLabel={t("region")}
        header={
          <div className="flex max-w-xl flex-col items-start gap-4">
            <SampleTag />
            <SectionHeading
              id="featured-title"
              eyebrow={sample.eyebrow}
              title={sample.title}
              lead={sample.lead}
            />
          </div>
        }
      >
        {sample.items.map((p, i) => (
          <div
            key={p.slug}
            className={
              i === 0
                ? "flex w-[84%] shrink-0 flex-col sm:w-[28rem]"
                : "flex w-[84%] shrink-0 flex-col sm:w-[20.5rem]"
            }
          >
            <ServiceCard
              className="h-full"
              title={p.name}
              description={p.description}
              href="/pujas"
              meta={
                <>
                  <span className="inline-flex items-center gap-1.5">
                    <ClockIcon aria-hidden="true" className="size-4" />
                    {p.duration}
                  </span>
                  <span
                    className="inline-flex items-center gap-1.5"
                    aria-label={sample.ratingLabel
                      .replace("{rating}", String(p.rating))
                      .replace("{count}", String(p.reviews))}
                  >
                    <StarIcon
                      aria-hidden="true"
                      className="size-4 fill-gold-ink text-gold-ink"
                    />
                    {p.rating} ({p.reviews})
                  </span>
                </>
              }
              price={rupee.format(p.price)}
              priceNote={p.priceNote}
              action={
                <Button asChild variant="primary-light" size="sm">
                  <Link href="/pujas">{t("view")}</Link>
                </Button>
              }
            />
          </div>
        ))}
      </PujaScroller>
      <div className="mt-6">
        <Button asChild variant="link" arrow>
          <Link href="/pujas">{sample.cta}</Link>
        </Button>
      </div>
    </Section>
  );
}

import { CalendarIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Particles } from "@/components/art";
import { Card } from "@/components/ui/card";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import { Link } from "@/i18n/navigation";
import { formatDateRange, pickText, pujaName } from "@/lib/catalog/format";
import type { FestivalSummary } from "@/lib/catalog/types";
import { Breadcrumbs, type BreadcrumbItem } from "./breadcrumbs";

/** /festivals: the published festivals, upcoming first. */
export function FestivalList({
  items,
  crumbs,
}: {
  items: FestivalSummary[];
  crumbs: BreadcrumbItem[];
}) {
  const t = useTranslations("catalog.festivals");
  const locale = useLocale();
  return (
    <>
      <Section
        variant="dark"
        gradient
        pattern="mandala"
        patternPosition="right"
        size="compact"
        underNav
        waveTo="ivory"
        waveShape={2}
        className="pb-24 md:pb-28"
        background={<Particles count={12} seed={5} />}
        innerClassName="flex flex-col gap-8 pb-6"
      >
        <Breadcrumbs items={crumbs} />
        <SectionHeading
          as="h1"
          size="h1"
          eyebrow={t("eyebrow")}
          title={t("title")}
          lead={t("lead")}
          className="enter max-w-3xl"
        />
      </Section>
      <Section variant="ivory" size="compact" className="pb-24">
        {items.length === 0 ? (
          <div className="rounded-lg border border-dashed border-ctx-line px-6 py-16 text-center">
            <h2 className="type-h3 text-ctx-heading">{t("emptyTitle")}</h2>
            <p className="mt-2 type-body text-ctx-body">{t("emptyBody")}</p>
          </div>
        ) : (
          <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {items.map((f) => (
              <li key={f.id}>
                <Card variant="plain" interactive className="flex h-full flex-col gap-3">
                  <p className="inline-flex items-center gap-2 type-body-sm text-ctx-muted">
                    <CalendarIcon aria-hidden="true" className="size-4" />
                    {formatDateRange(f.startsOn, f.endsOn, locale)}
                  </p>
                  <h2 className="type-h3 text-ctx-heading">
                    <Link
                      href={`/festivals/${f.slug}`}
                      className="after:absolute after:inset-0 after:content-['']"
                    >
                      {pujaName(f, locale)}
                    </Link>
                  </h2>
                  <p className="type-body-sm text-ctx-body">
                    {pickText(f.descriptionEn, f.descriptionHi, locale)}
                  </p>
                </Card>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}

import { FlowerIcon, MapPinIcon, ShieldCheckIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Breadcrumbs, type BreadcrumbItem } from "@/components/catalog/breadcrumbs";
import { TempleSilhouette } from "@/components/pages/illustrations";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Section } from "@/components/ui/section";
import { Link } from "@/i18n/navigation";
import { formatMoney } from "@/lib/bookings/money";
import { humanizeSlug, pickName, templeName } from "@/lib/temples/format";
import type { Offering, TempleDetail } from "@/lib/temples/types";
import type { DeityLabel } from "./temple-card";
import { TemplePujasSection } from "./temple-pujas-section";

/** Plain paragraphs from admin-entered text (blank line = new paragraph). Never rendered as HTML. */
function paragraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

function OfferingRow({ temple, offering }: { temple: TempleDetail; offering: Offering }) {
  const t = useTranslations("temples.detail");
  const locale = useLocale();
  const description = pickName(
    offering.description ?? "",
    offering.descriptionHi,
    locale,
  );
  return (
    <li>
      <Card
        variant="cream"
        className="flex flex-col gap-3"
        data-testid={`offering-${offering.id}`}
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="type-h3 [overflow-wrap:anywhere] text-ctx-heading">
            {pickName(offering.name, offering.nameHi, locale)}
          </h3>
          <p className="type-numeral text-2xl text-ctx-accent">
            {offering.amountPaise !== null
              ? formatMoney(offering.amountPaise)
              : t("customRange", {
                  min: formatMoney(offering.minPaise),
                  max: formatMoney(offering.maxPaise),
                })}
          </p>
        </div>
        {description ? <p className="type-body-sm text-ctx-body">{description}</p> : null}
        <Button asChild variant="secondary-light" size="sm" className="self-start">
          <Link
            href={`/chadava/offer?temple=${encodeURIComponent(temple.slug)}&offering=${encodeURIComponent(offering.id)}`}
          >
            {t("offer")}
          </Link>
        </Button>
      </Card>
    </li>
  );
}

/**
 * /temples/<slug>: who the temple is, what can be offered (chadawa), and, when the temple pujas
 * endpoints answer, its upcoming pujas. Public data only: nothing about bank, documents or payouts.
 */
export function TempleDetailView({
  temple,
  offerings,
  deities,
  crumbs,
}: {
  temple: TempleDetail;
  offerings: Offering[];
  deities: DeityLabel[];
  crumbs: BreadcrumbItem[];
}) {
  const locale = useLocale();
  const t = useTranslations("temples.detail");
  const name = templeName(temple, locale);
  const description = pickName(temple.description ?? "", temple.descriptionHi, locale);
  const deityName = (slug: string) => {
    const d = deities.find((x) => x.slug === slug);
    return d ? pickName(d.nameEn, d.nameHi, locale) : humanizeSlug(slug);
  };

  return (
    <Section
      variant="ivory"
      underNav
      size="compact"
      innerClassName="flex flex-col gap-10"
    >
      <header className="flex flex-col gap-4">
        <Breadcrumbs items={crumbs} />
        <div className="flex items-start gap-5">
          <TempleSilhouette
            aria-hidden="true"
            className="hidden h-20 w-auto shrink-0 text-gold-ink sm:block"
          />
          <div className="flex min-w-0 flex-col gap-3">
            <h1 className="type-h1 [overflow-wrap:anywhere] text-ctx-heading">{name}</h1>
            <p className="flex items-center gap-2 type-body text-ctx-muted">
              <MapPinIcon aria-hidden="true" className="size-5 shrink-0" />
              {[temple.city, temple.state].filter(Boolean).join(", ")}
            </p>
            <p className="type-body-sm text-ctx-muted" data-testid="legal-name">
              {t("runBy", { legalName: temple.legalName })}
            </p>
            <ul className="flex flex-wrap gap-2">
              <li>
                <Badge variant="success">
                  <ShieldCheckIcon aria-hidden="true" />
                  {t("verified")}
                </Badge>
              </li>
              {temple.deitySlugs.map((slug) => (
                <li key={slug}>
                  <Badge variant="neutral">{deityName(slug)}</Badge>
                </li>
              ))}
            </ul>
          </div>
        </div>
        {description ? (
          <div className="flex max-w-2xl flex-col gap-3 type-body text-ctx-body">
            {paragraphs(description).map((p) => (
              <p key={p}>{p}</p>
            ))}
          </div>
        ) : null}
      </header>

      <section aria-labelledby="offerings-heading" className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <FlowerIcon aria-hidden="true" className="size-6 text-gold-ink" />
          <h2 id="offerings-heading" className="type-h2 text-ctx-heading">
            {t("offeringsTitle")}
          </h2>
        </div>
        <p className="max-w-2xl type-body-sm text-ctx-muted">{t("offeringsNote")}</p>
        {offerings.length === 0 ? (
          <Card variant="cream" data-testid="no-offerings">
            <p className="type-body text-ctx-body">{t("noOfferings")}</p>
          </Card>
        ) : (
          <ul className="grid gap-4 md:grid-cols-2">
            {offerings.map((o) => (
              <OfferingRow key={o.id} temple={temple} offering={o} />
            ))}
          </ul>
        )}
      </section>

      <TemplePujasSection slug={temple.slug} />
    </Section>
  );
}

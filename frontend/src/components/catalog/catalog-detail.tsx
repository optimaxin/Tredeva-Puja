import { CheckIcon, ClockIcon, HomeIcon, VideoIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Mandala, Particles } from "@/components/art";
import { PujaScene } from "@/components/pages/puja-scene";
import { Faq } from "@/components/pages/faq";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import { Link } from "@/i18n/navigation";
import {
  formatDuration,
  formatPaise,
  motifFor,
  pickText,
  pujaName,
  pujaShort,
} from "@/lib/catalog/format";
import type { PujaDetail } from "@/lib/catalog/types";
import { Breadcrumbs, type BreadcrumbItem } from "./breadcrumbs";
import { CatalogCard } from "./catalog-card";

/** Plain paragraphs from admin-entered text (blank line = new paragraph). Never rendered as HTML. */
function paragraphs(text: string): string[] {
  return text
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}

export function CatalogPujaDetail({
  puja,
  crumbs,
}: {
  puja: PujaDetail;
  crumbs: BreadcrumbItem[];
}) {
  const locale = useLocale();
  const t = useTranslations("catalog.detail");
  const name = pujaName(puja, locale);
  const native = locale === "hi" ? puja.nameEn : puja.nameHi;
  const description = pickText(puja.descriptionEn, puja.descriptionHi, locale);
  const benefits = (locale === "hi" ? puja.benefitsHi : puja.benefitsEn).length
    ? locale === "hi"
      ? puja.benefitsHi
      : puja.benefitsEn
    : locale === "hi"
      ? puja.benefitsEn
      : puja.benefitsHi;
  const faqs = puja.faqs.map((f) => ({
    q: pickText(f.qEn, f.qHi, locale),
    a: pickText(f.aEn, f.aHi, locale),
  }));

  return (
    <div>
      <Section
        variant="dark"
        size="hero"
        glow="top-left"
        className="max-md:pb-24"
        background={
          <>
            <div aria-hidden="true" className="absolute inset-0 bg-grad-hero" />
            <Mandala
              aria-hidden="true"
              className="absolute top-1/2 -right-[18%] size-[min(130vw,1000px)] -translate-y-1/2 text-gold opacity-[0.07]"
            />
            {puja.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- R2 image behind Cloudflare, sized by CSS
              <img
                src={puja.imageUrl}
                alt=""
                fetchPriority="high"
                className="absolute inset-y-0 right-0 hidden h-full w-1/2 object-cover opacity-70 md:block"
              />
            ) : (
              <PujaScene
                motif={motifFor(puja.slug)}
                className="absolute top-[54%] -right-[14%] w-[min(120vw,760px)] -translate-y-1/2 text-gold opacity-25 md:right-[2%] md:w-[min(52vw,740px)] md:opacity-90"
              />
            )}
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-gradient-to-r from-indigo-deep via-indigo-deep/80 to-transparent md:via-indigo-deep/55"
            />
            <Particles count={14} seed={13} />
          </>
        }
        innerClassName="flex flex-col gap-8"
      >
        <Breadcrumbs items={crumbs} />
        <div className="enter flex max-w-2xl flex-col items-start gap-5">
          <div className="flex flex-wrap items-center gap-3">
            {puja.category ? (
              <Link href={`/puja-category/${puja.category.slug}`}>
                <Badge variant="gold">{pujaName(puja.category, locale)}</Badge>
              </Link>
            ) : null}
            {puja.deity ? (
              <Link href={`/deity/${puja.deity.slug}`}>
                <Badge variant="neutral">{pujaName(puja.deity, locale)}</Badge>
              </Link>
            ) : null}
          </div>
          <h1 className="type-display text-ctx-heading">{name}</h1>
          <p className="type-body-sm text-ctx-muted" lang={locale === "hi" ? "en" : "hi"}>
            <span className="sr-only">{t("native")}: </span>
            {native}
          </p>
          <p className="type-lead text-ctx-body measure">{pujaShort(puja, locale)}</p>
          {puja.fromPricePaise !== null ? (
            <p className="type-numeral text-5xl text-ctx-accent">
              {t("fromPrice", { price: formatPaise(puja.fromPricePaise, locale) })}
            </p>
          ) : null}
        </div>
      </Section>

      <Section variant="ivory" className="pb-24" innerClassName="flex flex-col gap-16">
        <div className="grid gap-6 md:grid-cols-2">
          {puja.modes.map((m) => (
            <Card key={m.mode} variant="plain" className="flex flex-col gap-3">
              <div className="flex items-center gap-3 text-ctx-accent">
                {m.mode === "online" ? (
                  <VideoIcon aria-hidden="true" className="size-6" />
                ) : (
                  <HomeIcon aria-hidden="true" className="size-6" />
                )}
                <h2 className="type-h3 text-ctx-heading">{t(`mode.${m.mode}`)}</h2>
              </div>
              <p className="type-body-sm text-ctx-body">{t(`modeNote.${m.mode}`)}</p>
              <p className="inline-flex items-center gap-2 type-body-sm text-ctx-muted">
                <ClockIcon aria-hidden="true" className="size-4" />
                {formatDuration(m.durationMinutes, locale)}
              </p>
              <p className="type-numeral text-3xl text-ctx-accent">
                {m.basePricePaise !== null
                  ? formatPaise(m.basePricePaise, locale)
                  : t("priceSoon")}
              </p>
            </Card>
          ))}
        </div>

        {description ? (
          <div className="grid gap-8 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <SectionHeading eyebrow={t("aboutEyebrow")} title={t("aboutTitle")} />
            </div>
            <div className="flex flex-col gap-4 lg:col-span-8">
              {paragraphs(description).map((p) => (
                <p key={p} className="type-body text-ctx-body measure">
                  {p}
                </p>
              ))}
            </div>
          </div>
        ) : null}

        {benefits.length > 0 ? (
          <div className="grid gap-8 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <SectionHeading eyebrow={t("benefitsEyebrow")} title={t("benefitsTitle")} />
            </div>
            <div className="flex flex-col gap-4 lg:col-span-8">
              <ul className="flex flex-col gap-3">
                {benefits.map((b) => (
                  <li key={b} className="flex gap-3 type-body text-ctx-body">
                    <CheckIcon
                      aria-hidden="true"
                      className="mt-1 size-5 shrink-0 text-ctx-accent"
                    />
                    {b}
                  </li>
                ))}
              </ul>
              <p className="type-body-sm text-ctx-muted">{t("benefitsNote")}</p>
            </div>
          </div>
        ) : null}

        <Card variant="cream" className="flex flex-col gap-2">
          <h2 className="type-h3 text-ctx-heading">{t("bookingSoonTitle")}</h2>
          <p className="type-body text-ctx-body measure">{t("bookingSoonBody")}</p>
        </Card>

        {faqs.length > 0 ? (
          <div className="grid gap-8 lg:grid-cols-12">
            <div className="lg:col-span-4">
              <SectionHeading eyebrow={t("faqEyebrow")} title={t("faqTitle")} />
            </div>
            <div className="lg:col-span-8">
              <Faq items={faqs} name={`faq-${puja.slug}`} />
            </div>
          </div>
        ) : null}

        {puja.related.length > 0 ? (
          <div className="flex flex-col gap-8">
            <SectionHeading eyebrow={t("relatedEyebrow")} title={t("relatedTitle")} />
            <ul className="grid gap-6 sm:grid-cols-2 lg:grid-cols-4">
              {puja.related.map((r) => (
                <li key={r.id}>
                  <CatalogCard puja={r} headingAs="h3" />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Section>
    </div>
  );
}

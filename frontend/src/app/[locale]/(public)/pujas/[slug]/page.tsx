import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { pick } from "@/components/pages/format";
import {
  PujaHero,
  PujaHow,
  PujaIncluded,
  PujaOverview,
  PujaPandits,
  PujaReviewsSimilar,
  PujaStickyBar,
} from "@/components/pages/puja-detail";
import { getSamplePuja, samplePujas } from "@/content/sample/pages";
import { routing } from "@/i18n/routing";
import { SHOW_SAMPLE_CONTENT } from "@/lib/sample-content";
import { noIndex } from "@/lib/seo";
import { getAppUrl } from "@/lib/site";

/**
 * Puja detail pages exist only for the sample catalogue (dev / staging). In production
 * there are no real pujas yet, so no slug resolves and every request is a localised 404.
 */
export function generateStaticParams() {
  if (!SHOW_SAMPLE_CONTENT) return [];
  return routing.locales.flatMap((locale) =>
    samplePujas.map((p) => ({ locale, slug: p.slug })),
  );
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/pujas/[slug]">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale) || !SHOW_SAMPLE_CONTENT) return {};
  const puja = getSamplePuja(slug);
  if (!puja) return {};
  const t = await getTranslations({ locale, namespace: "pages.pujaDetail" });
  return {
    title: `${pick(puja.name, locale)} (${t("metaSuffix")})`,
    description: pick(puja.tagline, locale),
    robots: noIndex,
  };
}

export default async function Page({ params }: PageProps<"/[locale]/pujas/[slug]">) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const puja = SHOW_SAMPLE_CONTENT ? getSamplePuja(slug) : undefined;
  if (!puja) notFound();

  const tb = await getTranslations({ locale, namespace: "pages.breadcrumb" });
  const base = getAppUrl().origin;
  // Structure only (a breadcrumb): no Product / Offer / AggregateRating, because the
  // price, rating and reviews on this page are sample data, not facts.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: tb("home"), item: `${base}/${locale}` },
      {
        "@type": "ListItem",
        position: 2,
        name: tb("pujas"),
        item: `${base}/${locale}/pujas`,
      },
      {
        "@type": "ListItem",
        position: 3,
        name: pick(puja.name, locale),
        item: `${base}/${locale}/pujas/${puja.slug}`,
      },
    ],
  };

  return (
    <div>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <PujaHero puja={puja} locale={locale} />
      <PujaOverview puja={puja} locale={locale} />
      <PujaIncluded puja={puja} locale={locale} />
      <PujaHow />
      <PujaPandits puja={puja} locale={locale} />
      <PujaReviewsSimilar puja={puja} locale={locale} />
      <PujaStickyBar puja={puja} locale={locale} />
    </div>
  );
}

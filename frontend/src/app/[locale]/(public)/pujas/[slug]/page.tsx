import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound, permanentRedirect } from "next/navigation";
import { CatalogPujaDetail } from "@/components/catalog/catalog-detail";
import { JsonLd } from "@/components/catalog/json-ld";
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
import { getPuja, getPujaSlugs, isRedirect } from "@/lib/catalog/api";
import { pickText, pujaName } from "@/lib/catalog/format";
import { breadcrumbLd, faqLd, pujaServiceLd } from "@/lib/catalog/jsonld";
import { catalogMetadata } from "@/lib/catalog/metadata";
import { SHOW_SAMPLE_CONTENT } from "@/lib/sample-content";
import { noIndex } from "@/lib/seo";
import { getAppUrl, SITE_NAME } from "@/lib/site";

// ISR: pages for slugs published after the build render on first request, then refresh every 5 minutes.
export const revalidate = 300;
export const dynamicParams = true;

/**
 * Real pujas come from the catalog API (published only). The invented sample catalogue still
 * resolves in dev / staging (SHOW_SAMPLE_CONTENT); in production an unknown slug is a localised 404.
 */
export async function generateStaticParams() {
  const live = (await getPujaSlugs()).items.map((i) => i.slug);
  const sample = SHOW_SAMPLE_CONTENT ? samplePujas.map((p) => p.slug) : [];
  const slugs = [...new Set([...live, ...sample])];
  return routing.locales.flatMap((locale) => slugs.map((slug) => ({ locale, slug })));
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/pujas/[slug]">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const live = await getPuja(slug);
  if (live.status === "ok" && !isRedirect(live.data)) {
    const p = live.data;
    const name = pujaName(p, locale);
    return catalogMetadata({
      locale,
      path: `/pujas/${p.slug}`,
      title: name,
      description: pickText(p.shortDescriptionEn, p.shortDescriptionHi, locale),
      imageUrl: p.imageUrl ?? `/api/og/puja/${p.slug}`,
    });
  }
  if (!SHOW_SAMPLE_CONTENT) return {};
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

  const live = await getPuja(slug);
  if (live.status === "ok") {
    if (isRedirect(live.data))
      permanentRedirect(`/${locale}/pujas/${live.data.redirectTo}`);
    const p = live.data;
    const tb = await getTranslations({ locale, namespace: "pages.breadcrumb" });
    const base = getAppUrl().origin;
    const name = pujaName(p, locale);
    const pageUrl = `${base}/${locale}/pujas/${p.slug}`;
    return (
      <>
        <JsonLd
          data={pujaServiceLd(p, locale, { page: pageUrl, site: base, brand: SITE_NAME })}
        />
        <JsonLd data={faqLd(p, locale)} />
        <JsonLd
          data={breadcrumbLd([
            { name: tb("home"), url: `${base}/${locale}` },
            { name: tb("pujas"), url: `${base}/${locale}/pujas` },
            { name, url: pageUrl },
          ])}
        />
        <CatalogPujaDetail
          puja={p}
          crumbs={[{ label: tb("pujas"), href: "/pujas" }, { label: name }]}
        />
      </>
    );
  }
  // A transient API failure must not be cached as a 404: throw so ISR keeps the last good page.
  if (live.status === "unavailable" && !SHOW_SAMPLE_CONTENT) {
    throw new Error("Catalog API unavailable");
  }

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

import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import {
  TemplesCompare,
  TemplesHero,
  TemplesHow,
  TemplesList,
} from "@/components/pages/temples-sections";
import { routing } from "@/i18n/routing";
import { SHOW_SAMPLE_CONTENT } from "@/lib/sample-content";
import { noIndex } from "@/lib/seo";
import { getAppUrl } from "@/lib/site";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/temples">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "pages.temples.meta" });
  // Temple Pujas open after the first launch, so this page stays out of search results.
  return { title: t("title"), description: t("description"), robots: noIndex };
}

export default async function Page({ params }: PageProps<"/[locale]/temples">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const tb = await getTranslations({ locale, namespace: "pages.breadcrumb" });
  const base = getAppUrl().origin;
  // Structure only: a breadcrumb. No Event or Offer markup, as nothing is bookable yet.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: tb("home"), item: `${base}/${locale}` },
      {
        "@type": "ListItem",
        position: 2,
        name: tb("temples"),
        item: `${base}/${locale}/temples`,
      },
    ],
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <TemplesHero />
      <TemplesCompare />
      <TemplesHow />
      <TemplesList sample={SHOW_SAMPLE_CONTENT} locale={locale} />
    </>
  );
}

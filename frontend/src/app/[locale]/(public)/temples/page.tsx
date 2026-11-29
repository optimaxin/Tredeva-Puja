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
import { getDeities } from "@/lib/catalog/api";
import { SHOW_SAMPLE_CONTENT } from "@/lib/sample-content";
import { localeAlternates, noIndex } from "@/lib/seo";
import { getAppUrl } from "@/lib/site";
import { getAllTemples } from "@/lib/temples/api";

// ISR: the temple list comes from the API (decision 13) and refreshes every 5 minutes.
export const revalidate = 300;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/temples">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "pages.temples.meta" });
  // Indexable only when real temples exist and this is not a sample build; until then it is a
  // "coming soon" page and stays out of search results.
  const temples = await getAllTemples();
  if (!SHOW_SAMPLE_CONTENT && temples.status === "ok" && temples.data.length > 0) {
    return {
      title: t("titleLive"),
      description: t("descriptionLive"),
      alternates: localeAlternates(locale, "/temples"),
    };
  }
  return { title: t("title"), description: t("description"), robots: noIndex };
}

export default async function Page({ params }: PageProps<"/[locale]/temples">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const tb = await getTranslations({ locale, namespace: "pages.breadcrumb" });
  const base = getAppUrl().origin;
  const fetched = await getAllTemples();
  // The API answered: show what it sent (or an honest empty state), never sample fixtures.
  const live =
    fetched.status === "ok"
      ? { temples: fetched.data, deities: (await getDeities()).items }
      : undefined;
  const hasTemples = (live?.temples.length ?? 0) > 0;
  // Structure only: a breadcrumb. No Event or Offer markup.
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
      <TemplesHero live={hasTemples} />
      <TemplesCompare />
      <TemplesHow live={hasTemples} />
      <TemplesList sample={SHOW_SAMPLE_CONTENT && !live} locale={locale} live={live} />
    </>
  );
}

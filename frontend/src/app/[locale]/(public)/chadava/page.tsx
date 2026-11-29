import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import {
  CHADAVA_FAQ_KEYS,
  ChadavaFaq,
  ChadavaHero,
  ChadavaHow,
  ChadavaTrust,
  ChadavaTypes,
  ChadavaWhat,
} from "@/components/pages/chadava-sections";
import { caveat } from "@/components/home/caveat";
import { routing } from "@/i18n/routing";
import { getDeities } from "@/lib/catalog/api";
import { isIndexable } from "@/lib/indexable";
import { SHOW_SAMPLE_CONTENT } from "@/lib/sample-content";
import { localeAlternates, noIndex } from "@/lib/seo";
import { getAppUrl } from "@/lib/site";
import { getAllTemples } from "@/lib/temples/api";

// ISR: the temple list comes from the API (decision 13) and refreshes every 5 minutes.
export const revalidate = 300;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/chadava">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "pages.chadava.meta" });
  // The page is an explainer with no data, so it is indexable in production. Sample builds
  // (which can show invented temples and prices here) stay out of search results.
  return {
    title: t("title"),
    description: t("description"),
    ...(isIndexable("/chadava")
      ? { alternates: localeAlternates(locale, "/chadava") }
      : { robots: noIndex }),
  };
}

export default async function Page({ params }: PageProps<"/[locale]/chadava">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const t = await getTranslations({ locale, namespace: "pages.chadava.faq" });
  const tb = await getTranslations({ locale, namespace: "pages.breadcrumb" });
  const tm = await getTranslations({ locale, namespace: "pages.chadava.meta" });
  const faq = CHADAVA_FAQ_KEYS.map((k) => ({
    q: t(`q${k}` as "q1"),
    a: t(`a${k}` as "a1"),
  }));
  const base = getAppUrl().origin;
  const fetched = await getAllTemples();
  // The API answered: show what it sent (or an honest empty state), never sample fixtures.
  const live =
    fetched.status === "ok"
      ? { temples: fetched.data, deities: (await getDeities()).items }
      : undefined;
  const hasTemples = (live?.temples.length ?? 0) > 0;

  // Real facts only: the breadcrumb, and the FAQ text that is on the page itself.
  const jsonLd = [
    {
      "@context": "https://schema.org",
      "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: tb("home"), item: `${base}/${locale}` },
        {
          "@type": "ListItem",
          position: 2,
          name: tb("chadava"),
          item: `${base}/${locale}/chadava`,
        },
      ],
    },
    {
      "@context": "https://schema.org",
      "@type": "FAQPage",
      name: tm("title"),
      mainEntity: faq.map(({ q, a }) => ({
        "@type": "Question",
        name: q,
        acceptedAnswer: { "@type": "Answer", text: a },
      })),
    },
  ];

  return (
    <div className={caveat.variable}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <ChadavaHero live={hasTemples} />
      <ChadavaWhat />
      <ChadavaHow live={hasTemples} />
      <ChadavaTypes sample={SHOW_SAMPLE_CONTENT && !live} locale={locale} live={live} />
      <ChadavaTrust />
      <ChadavaFaq items={faq} live={hasTemples} />
    </div>
  );
}

import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { CatalogListing } from "@/components/catalog/catalog-listing";
import { JsonLd } from "@/components/catalog/json-ld";
import { PujasSoonView } from "@/components/pages/pujas-sections";
import { routing } from "@/i18n/routing";
import { getAllPujas, getCategories, getDeities } from "@/lib/catalog/api";
import { breadcrumbLd } from "@/lib/catalog/jsonld";
import { catalogMetadata } from "@/lib/catalog/metadata";
import { noIndex } from "@/lib/seo";
import { getAppUrl } from "@/lib/site";

// ISR: rebuilt at most every 5 minutes, so the catalog never hits the API per visitor.
export const revalidate = 300;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/pujas">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const live = await getAllPujas();
  if (live.length > 0) {
    const t = await getTranslations({ locale, namespace: "catalog.list" });
    return catalogMetadata({
      locale,
      path: "/pujas",
      title: t("metaTitle"),
      description: t("metaDescription"),
    });
  }
  const t = await getTranslations({ locale, namespace: "pages.pujas.meta" });
  // The "launching soon" state stays out of search results.
  return {
    title: t("soonTitle"),
    description: t("soonDescription"),
    robots: noIndex,
  };
}

export default async function Page({ params }: PageProps<"/[locale]/pujas">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const [items, categories, deities] = await Promise.all([
    getAllPujas(),
    getCategories(),
    getDeities(),
  ]);

  if (items.length > 0) {
    const [t, tb] = await Promise.all([
      getTranslations({ locale, namespace: "catalog.list" }),
      getTranslations({ locale, namespace: "pages.breadcrumb" }),
    ]);
    const base = getAppUrl().origin;
    return (
      <>
        <JsonLd
          data={breadcrumbLd([
            { name: tb("home"), url: `${base}/${locale}` },
            { name: tb("pujas"), url: `${base}/${locale}/pujas` },
          ])}
        />
        <CatalogListing
          eyebrow={t("eyebrow")}
          title={t("title")}
          lead={t("lead")}
          crumbs={[{ label: tb("pujas") }]}
          items={items}
          categories={categories.items}
          deities={deities.items}
          showSearch
        />
      </>
    );
  }

  return <PujasSoonView />;
}

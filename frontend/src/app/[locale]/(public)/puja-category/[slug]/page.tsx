import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { CatalogListing } from "@/components/catalog/catalog-listing";
import { JsonLd } from "@/components/catalog/json-ld";
import { routing } from "@/i18n/routing";
import { getAllPujas, getCategories, getDeities } from "@/lib/catalog/api";
import { pickText, pujaName } from "@/lib/catalog/format";
import { breadcrumbLd } from "@/lib/catalog/jsonld";
import { catalogMetadata } from "@/lib/catalog/metadata";
import { getAppUrl } from "@/lib/site";

export const revalidate = 300;
export const dynamicParams = true;

export async function generateStaticParams() {
  const { items } = await getCategories();
  return routing.locales.flatMap((locale) =>
    items.map((c) => ({ locale, slug: c.slug })),
  );
}

async function load(slug: string) {
  const { items } = await getCategories();
  return items.find((c) => c.slug === slug) ?? null;
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/puja-category/[slug]">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const category = await load(slug);
  if (!category) return {};
  const t = await getTranslations({ locale, namespace: "catalog.category" });
  const name = pujaName(category, locale);
  return catalogMetadata({
    locale,
    path: `/puja-category/${slug}`,
    title: t("metaTitle", { name }),
    description:
      pickText(category.descriptionEn, category.descriptionHi, locale) ||
      t("metaDescription", { name }),
    imageUrl: category.imageUrl,
  });
}

export default async function Page({
  params,
}: PageProps<"/[locale]/puja-category/[slug]">) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const category = await load(slug);
  if (!category) notFound();

  const [items, categories, deities, t, tb] = await Promise.all([
    getAllPujas({ category: slug }),
    getCategories(),
    getDeities(),
    getTranslations({ locale, namespace: "catalog.category" }),
    getTranslations({ locale, namespace: "pages.breadcrumb" }),
  ]);
  const name = pujaName(category, locale);
  const base = getAppUrl().origin;
  return (
    <>
      <JsonLd
        data={breadcrumbLd([
          { name: tb("home"), url: `${base}/${locale}` },
          { name: tb("pujas"), url: `${base}/${locale}/pujas` },
          { name, url: `${base}/${locale}/puja-category/${slug}` },
        ])}
      />
      <CatalogListing
        eyebrow={t("eyebrow")}
        title={name}
        lead={
          pickText(category.descriptionEn, category.descriptionHi, locale) || undefined
        }
        crumbs={[{ label: tb("pujas"), href: "/pujas" }, { label: name }]}
        items={items}
        categories={categories.items}
        deities={deities.items}
        activeSlug={slug}
      />
    </>
  );
}

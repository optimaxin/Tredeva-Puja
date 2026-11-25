import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { CatalogListing } from "@/components/catalog/catalog-listing";
import { JsonLd } from "@/components/catalog/json-ld";
import { routing } from "@/i18n/routing";
import { getFestival, getFestivals } from "@/lib/catalog/api";
import { formatDateRange, pickText, pujaName } from "@/lib/catalog/format";
import { breadcrumbLd } from "@/lib/catalog/jsonld";
import { catalogMetadata } from "@/lib/catalog/metadata";
import { getAppUrl } from "@/lib/site";

export const revalidate = 300;
export const dynamicParams = true;

export async function generateStaticParams() {
  const { items } = await getFestivals();
  return routing.locales.flatMap((locale) =>
    items.map((f) => ({ locale, slug: f.slug })),
  );
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/festivals/[slug]">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const r = await getFestival(slug);
  if (r.status !== "ok") return {};
  const f = r.data;
  const t = await getTranslations({ locale, namespace: "catalog.festival" });
  const name = pujaName(f, locale);
  return catalogMetadata({
    locale,
    path: `/festivals/${slug}`,
    title: t("metaTitle", { name }),
    description:
      pickText(f.descriptionEn, f.descriptionHi, locale) ||
      t("metaDescription", { name }),
    imageUrl: f.imageUrl,
  });
}

export default async function Page({ params }: PageProps<"/[locale]/festivals/[slug]">) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const r = await getFestival(slug);
  if (r.status === "notfound") notFound();
  if (r.status === "unavailable") throw new Error("Catalog API unavailable");
  const f = r.data;
  const [t, tb] = await Promise.all([
    getTranslations({ locale, namespace: "catalog.festival" }),
    getTranslations({ locale, namespace: "pages.breadcrumb" }),
  ]);
  const name = pujaName(f, locale);
  const base = getAppUrl().origin;
  const description = pickText(f.descriptionEn, f.descriptionHi, locale);
  const dates = formatDateRange(f.startsOn, f.endsOn, locale);
  return (
    <>
      <JsonLd
        data={breadcrumbLd([
          { name: tb("home"), url: `${base}/${locale}` },
          { name: t("festivals"), url: `${base}/${locale}/festivals` },
          { name, url: `${base}/${locale}/festivals/${slug}` },
        ])}
      />
      <CatalogListing
        eyebrow={dates}
        title={name}
        lead={description || undefined}
        crumbs={[{ label: t("festivals"), href: "/festivals" }, { label: name }]}
        items={f.pujas}
      />
    </>
  );
}

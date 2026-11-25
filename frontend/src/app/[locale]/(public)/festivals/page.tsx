import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { FestivalList } from "@/components/catalog/festival-list";
import { JsonLd } from "@/components/catalog/json-ld";
import { routing } from "@/i18n/routing";
import { getFestivals } from "@/lib/catalog/api";
import { breadcrumbLd } from "@/lib/catalog/jsonld";
import { catalogMetadata } from "@/lib/catalog/metadata";
import { getAppUrl } from "@/lib/site";

export const revalidate = 300;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/festivals">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "catalog.festivals" });
  return catalogMetadata({
    locale,
    path: "/festivals",
    title: t("metaTitle"),
    description: t("metaDescription"),
  });
}

export default async function Page({ params }: PageProps<"/[locale]/festivals">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const [{ items }, t, tb] = await Promise.all([
    getFestivals(),
    getTranslations({ locale, namespace: "catalog.festivals" }),
    getTranslations({ locale, namespace: "pages.breadcrumb" }),
  ]);
  const base = getAppUrl().origin;
  return (
    <>
      <JsonLd
        data={breadcrumbLd([
          { name: tb("home"), url: `${base}/${locale}` },
          { name: t("title"), url: `${base}/${locale}/festivals` },
        ])}
      />
      <FestivalList items={items} crumbs={[{ label: t("title") }]} />
    </>
  );
}

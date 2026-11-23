import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { PujasCatalogueView, PujasSoonView } from "@/components/pages/pujas-sections";
import { toCatalogueItem } from "@/components/pages/sample-data";
import { samplePujas } from "@/content/sample/pages";
import { routing } from "@/i18n/routing";
import { SHOW_SAMPLE_CONTENT } from "@/lib/sample-content";
import { noIndex } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/pujas">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "pages.pujas.meta" });
  // Sample listings and the "launching soon" state both stay out of search results.
  return {
    title: SHOW_SAMPLE_CONTENT ? t("title") : t("soonTitle"),
    description: SHOW_SAMPLE_CONTENT ? t("description") : t("soonDescription"),
    robots: noIndex,
  };
}

export default async function Page({ params }: PageProps<"/[locale]/pujas">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  if (!SHOW_SAMPLE_CONTENT) return <PujasSoonView />;
  return (
    <PujasCatalogueView items={samplePujas.map((p) => toCatalogueItem(p, locale))} />
  );
}

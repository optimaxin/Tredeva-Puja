import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { BookingSoonView } from "@/components/pages/booking-soon";
import { pick } from "@/components/pages/format";
import { getSamplePuja, samplePujas } from "@/content/sample/pages";
import { routing } from "@/i18n/routing";
import { SHOW_SAMPLE_CONTENT } from "@/lib/sample-content";
import { noIndex } from "@/lib/seo";

export function generateStaticParams() {
  if (!SHOW_SAMPLE_CONTENT) return [];
  return routing.locales.flatMap((locale) =>
    samplePujas.map((p) => ({ locale, slug: p.slug })),
  );
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/pujas/[slug]/book">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale) || !SHOW_SAMPLE_CONTENT) return {};
  const puja = getSamplePuja(slug);
  if (!puja) return {};
  const t = await getTranslations({ locale, namespace: "pages.pujaDetail.book" });
  return {
    title: t("title", { puja: pick(puja.name, locale) }),
    robots: noIndex,
  };
}

export default async function Page({ params }: PageProps<"/[locale]/pujas/[slug]/book">) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const puja = SHOW_SAMPLE_CONTENT ? getSamplePuja(slug) : undefined;
  if (!puja) notFound();
  return <BookingSoonView puja={puja} locale={locale} />;
}

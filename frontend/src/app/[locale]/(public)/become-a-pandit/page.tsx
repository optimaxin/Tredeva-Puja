import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { HiringLanding } from "@/components/hiring/hiring-landing";
import { routing } from "@/i18n/routing";
import { SHOW_SAMPLE_CONTENT } from "@/lib/sample-content";
import { localeAlternates, noIndex } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/become-a-pandit">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta.becomePandit" });
  return {
    title: t("title"),
    description: t("description"),
    ...(SHOW_SAMPLE_CONTENT
      ? { robots: noIndex }
      : { alternates: localeAlternates(locale, "/become-a-pandit") }),
  };
}

export default async function Page({ params }: PageProps<"/[locale]/become-a-pandit">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return <HiringLanding />;
}

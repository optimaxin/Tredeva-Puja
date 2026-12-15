import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { PlatformLinks } from "@/components/admin/platform-links";
import { routing } from "@/i18n/routing";
import { noIndex } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/admin/links">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta.adminLinks" });
  return { title: t("title"), description: t("description"), robots: noIndex };
}

/** Open to everyone who can enter the admin area: it only lists links, each section still checks its own access. */
export default async function Page({ params }: PageProps<"/[locale]/admin/links">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return <PlatformLinks />;
}

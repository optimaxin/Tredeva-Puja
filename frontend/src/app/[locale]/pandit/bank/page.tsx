import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { BankView } from "@/components/pandit/bank-view";
import { routing } from "@/i18n/routing";
import { noIndex } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/pandit/bank">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta.panditBank" });
  return { title: t("title"), description: t("description"), robots: noIndex };
}

export default async function Page({ params }: PageProps<"/[locale]/pandit/bank">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return <BankView />;
}

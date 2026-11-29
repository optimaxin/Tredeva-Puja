import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { PujasView } from "@/components/temple-portal/pujas-view";
import { routing } from "@/i18n/routing";
import { templeMetadata } from "@/lib/temple-portal/page-meta";

export function generateMetadata({
  params,
}: PageProps<"/[locale]/temple-portal/pujas">): Promise<Metadata> {
  return templeMetadata(params, "pujas");
}

export default async function Page({
  params,
}: PageProps<"/[locale]/temple-portal/pujas">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return <PujasView />;
}

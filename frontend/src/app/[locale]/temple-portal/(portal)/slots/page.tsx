import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { SlotsView } from "@/components/temple-portal/slots-view";
import { routing } from "@/i18n/routing";
import { templeMetadata } from "@/lib/temple-portal/page-meta";

export function generateMetadata({
  params,
}: PageProps<"/[locale]/temple-portal/slots">): Promise<Metadata> {
  return templeMetadata(params, "slots");
}

export default async function Page({
  params,
}: PageProps<"/[locale]/temple-portal/slots">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return <SlotsView />;
}

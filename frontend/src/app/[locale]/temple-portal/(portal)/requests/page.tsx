import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { RequestsView } from "@/components/temple-portal/requests-view";
import { routing } from "@/i18n/routing";
import { templeMetadata } from "@/lib/temple-portal/page-meta";

export function generateMetadata({
  params,
}: PageProps<"/[locale]/temple-portal/requests">): Promise<Metadata> {
  return templeMetadata(params, "requests");
}

export default async function Page({
  params,
}: PageProps<"/[locale]/temple-portal/requests">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return <RequestsView />;
}

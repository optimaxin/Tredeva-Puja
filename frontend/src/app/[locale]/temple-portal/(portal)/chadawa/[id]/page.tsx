import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { ChadawaDetailView } from "@/components/temple-portal/chadawa-view";
import { routing } from "@/i18n/routing";
import { templeMetadata } from "@/lib/temple-portal/page-meta";

export function generateMetadata({
  params,
}: PageProps<"/[locale]/temple-portal/chadawa/[id]">): Promise<Metadata> {
  return templeMetadata(params, "chadawaDetail");
}

export default async function Page({
  params,
}: PageProps<"/[locale]/temple-portal/chadawa/[id]">) {
  const { locale, id } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return <ChadawaDetailView id={id} />;
}

import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { BookingsView } from "@/components/temple-portal/bookings-view";
import { routing } from "@/i18n/routing";
import { templeMetadata } from "@/lib/temple-portal/page-meta";

export function generateMetadata({
  params,
}: PageProps<"/[locale]/temple-portal/bookings">): Promise<Metadata> {
  return templeMetadata(params, "bookings");
}

export default async function Page({
  params,
}: PageProps<"/[locale]/temple-portal/bookings">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return <BookingsView />;
}

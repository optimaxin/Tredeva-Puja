import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { JobDetailView } from "@/components/pandit/jobs/job-detail-view";
import { routing } from "@/i18n/routing";
import { noIndex } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/pandit/jobs/[bookingId]">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta.panditJob" });
  return { title: t("title"), description: t("description"), robots: noIndex };
}

export default async function Page({
  params,
}: PageProps<"/[locale]/pandit/jobs/[bookingId]">) {
  const { locale, bookingId } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return <JobDetailView bookingId={bookingId} />;
}

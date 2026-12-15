import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { LiveSessionsAdmin } from "@/components/admin/live-sessions-admin";
import { RequireAccess } from "@/components/admin/require-access";
import { routing } from "@/i18n/routing";
import { noIndex } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/admin/live-sessions">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta.adminLiveSessions" });
  return { title: t("title"), description: t("description"), robots: noIndex };
}

export default async function Page({
  params,
}: PageProps<"/[locale]/admin/live-sessions">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return (
    <RequireAccess permission="bookings.manage">
      <LiveSessionsAdmin />
    </RequireAccess>
  );
}

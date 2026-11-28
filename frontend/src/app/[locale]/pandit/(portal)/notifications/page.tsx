import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { NotificationsList } from "@/components/notifications/notifications-list";
import { PanditShell } from "@/components/pandit/pandit-shell";
import { routing } from "@/i18n/routing";
import { noIndex } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/pandit/notifications">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta.panditNotifications" });
  return { title: t("title"), description: t("description"), robots: noIndex };
}

export default async function Page({
  params,
}: PageProps<"/[locale]/pandit/notifications">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "notifications" });
  return (
    <PanditShell title={t("title")} lead={t("lead")}>
      <NotificationsList />
    </PanditShell>
  );
}

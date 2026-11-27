import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { AccountShell } from "@/components/account/account-shell";
import { BookingList } from "@/components/bookings/booking-list";
import { routing } from "@/i18n/routing";
import { noIndex } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account/bookings">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta.bookings" });
  return { title: t("title"), description: t("description"), robots: noIndex };
}

export default async function Page({ params }: PageProps<"/[locale]/account/bookings">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "booking.list" });
  return (
    <AccountShell title={t("title")} lead={t("lead")}>
      <BookingList />
    </AccountShell>
  );
}

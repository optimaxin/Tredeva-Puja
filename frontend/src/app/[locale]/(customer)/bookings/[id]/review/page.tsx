import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { redirect } from "@/i18n/navigation";
import { routing } from "@/i18n/routing";

/** The short link from docs/PHASE9_CONTRACT.md ("/bookings/[id]/review") lands on the account page. */
export default async function Page({
  params,
}: PageProps<"/[locale]/bookings/[id]/review">) {
  const { locale, id } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  redirect({ href: `/account/bookings/${encodeURIComponent(id)}/review`, locale });
}

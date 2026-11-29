import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations } from "next-intl/server";
import { routing } from "@/i18n/routing";
import { noIndex } from "@/lib/seo";

export type TemplePageKey =
  | "signIn"
  | "dashboard"
  | "chadawa"
  | "chadawaDetail"
  | "bookings"
  | "slots"
  | "roster"
  | "offerings"
  | "pujas"
  | "requests"
  | "requestDetail"
  | "settlements"
  | "account"
  | "changePassword"
  | "adminRequests"
  | "adminRequest";

/** Title, description and `noindex` of a temple portal (or its admin inbox) page. Every one is noindex. */
export async function templeMetadata(
  params: Promise<{ locale: string }>,
  key: TemplePageKey,
): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta.templePortal" });
  return {
    title: t(`${key}.title`),
    description: t(`${key}.description`),
    robots: noIndex,
  };
}

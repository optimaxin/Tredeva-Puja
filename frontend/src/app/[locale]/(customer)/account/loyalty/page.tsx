import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { AccountShell } from "@/components/account/account-shell";
import { LoyaltyView } from "@/components/rewards/loyalty-view";
import { routing } from "@/i18n/routing";
import { noIndex } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account/loyalty">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta.accountLoyalty" });
  return { title: t("title"), description: t("description"), robots: noIndex };
}

export default async function Page({ params }: PageProps<"/[locale]/account/loyalty">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "loyalty" });
  return (
    <AccountShell title={t("pageTitle")} lead={t("lead")}>
      <LoyaltyView />
    </AccountShell>
  );
}

import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { RequireAccess } from "@/components/admin/require-access";
import { RewardsAdmin } from "@/components/admin/rewards-admin";
import { routing } from "@/i18n/routing";
import { noIndex } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/admin/rewards">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta.adminRewards" });
  return { title: t("title"), description: t("description"), robots: noIndex };
}

export default async function Page({ params }: PageProps<"/[locale]/admin/rewards">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return (
    <RequireAccess permission="rewards.manage">
      <RewardsAdmin />
    </RequireAccess>
  );
}

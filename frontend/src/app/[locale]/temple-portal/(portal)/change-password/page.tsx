import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { TempleChangePassword } from "@/components/temple-portal/change-password";
import { routing } from "@/i18n/routing";
import { templeMetadata } from "@/lib/temple-portal/page-meta";

export function generateMetadata({
  params,
}: PageProps<"/[locale]/temple-portal/change-password">): Promise<Metadata> {
  return templeMetadata(params, "changePassword");
}

export default async function Page({
  params,
}: PageProps<"/[locale]/temple-portal/change-password">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return <TempleChangePassword />;
}

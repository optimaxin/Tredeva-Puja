import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { RequireAccess } from "@/components/admin/require-access";
import { TempleRequestDetail } from "@/components/admin/temple-requests-admin";
import { routing } from "@/i18n/routing";
import { templeMetadata } from "@/lib/temple-portal/page-meta";

export function generateMetadata({
  params,
}: PageProps<"/[locale]/admin/temple-requests/[id]">): Promise<Metadata> {
  return templeMetadata(params, "adminRequest");
}

export default async function Page({
  params,
}: PageProps<"/[locale]/admin/temple-requests/[id]">) {
  const { locale, id } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  return (
    <RequireAccess permission="temples.manage">
      <TempleRequestDetail id={id} />
    </RequireAccess>
  );
}

import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { VideoJoinView } from "@/components/live/video-join-view";
import { PanditShell } from "@/components/pandit/pandit-shell";
import { routing } from "@/i18n/routing";
import { noIndex } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/pandit/jobs/[bookingId]/live">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta.panditJobLive" });
  return { title: t("title"), description: t("description"), robots: noIndex };
}

export default async function Page({
  params,
}: PageProps<"/[locale]/pandit/jobs/[bookingId]/live">) {
  const { locale, bookingId } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: "liveVideo" });
  return (
    <PanditShell title={t("title")}>
      <VideoJoinView
        role="pandit"
        bookingId={bookingId}
        backHref={`/pandit/jobs/${bookingId}`}
      />
    </PanditShell>
  );
}

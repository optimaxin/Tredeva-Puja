import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { PaymentDroppedView } from "@/components/bookings/payment-dropped";
import { Section } from "@/components/ui/section";
import { routing } from "@/i18n/routing";
import { noIndex } from "@/lib/seo";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/account/bookings/[id]/payment-dropped">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta.paymentDropped" });
  return { title: t("title"), description: t("description"), robots: noIndex };
}

export default async function Page({
  params,
  searchParams,
}: PageProps<"/[locale]/account/bookings/[id]/payment-dropped">) {
  const { locale, id } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const { reason } = await searchParams;
  const why = reason === "failed" ? "failed" : reason === "closed" ? "closed" : null;
  return (
    <Section variant="ivory" underNav size="compact">
      <PaymentDroppedView id={id} reason={why} />
    </Section>
  );
}

import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound, permanentRedirect } from "next/navigation";
import { LiveBookingGate } from "@/components/bookings/live-booking-gate";
import { NotBookable } from "@/components/bookings/not-bookable";
import { BookingGate } from "@/components/pages/booking-gate";
import { pick } from "@/components/pages/format";
import { getSamplePuja, samplePujas } from "@/content/sample/pages";
import { routing } from "@/i18n/routing";
import { toBookable, isBookable } from "@/lib/bookings/bookable";
import { getPuja, isRedirect } from "@/lib/catalog/api";
import { pujaName } from "@/lib/catalog/format";
import { SHOW_SAMPLE_CONTENT } from "@/lib/sample-content";
import { noIndex } from "@/lib/seo";

// The puja (id, name, priced modes) comes from the catalog API, cached like the detail page.
export const revalidate = 300;
export const dynamicParams = true;

export function generateStaticParams() {
  if (!SHOW_SAMPLE_CONTENT) return [];
  return routing.locales.flatMap((locale) =>
    samplePujas.map((p) => ({ locale, slug: p.slug })),
  );
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/pujas/[slug]/book">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "pages.pujaDetail.book" });
  const live = await getPuja(slug);
  if (live.status === "ok" && !isRedirect(live.data)) {
    return { title: t("title", { puja: pujaName(live.data, locale) }), robots: noIndex };
  }
  const sample = SHOW_SAMPLE_CONTENT ? getSamplePuja(slug) : undefined;
  if (!sample) return { robots: noIndex };
  return { title: t("title", { puja: pick(sample.name, locale) }), robots: noIndex };
}

export default async function Page({ params }: PageProps<"/[locale]/pujas/[slug]/book">) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const live = await getPuja(slug);
  if (live.status === "ok") {
    if (isRedirect(live.data)) {
      permanentRedirect(`/${locale}/pujas/${live.data.redirectTo}/book`);
    }
    if (!isBookable(live.data)) return <NotBookable slug={live.data.slug} />;
    return <LiveBookingGate puja={toBookable(live.data)} />;
  }
  // A transient API failure must not be cached as a 404 (same rule as the detail page).
  if (live.status === "unavailable" && !SHOW_SAMPLE_CONTENT) {
    throw new Error("Catalog API unavailable");
  }

  // Sample puja (dev / staging): it has no catalog id, so it cannot be booked for real.
  const sample = SHOW_SAMPLE_CONTENT ? getSamplePuja(slug) : undefined;
  if (!sample) notFound();
  return <BookingGate puja={sample} locale={locale} />;
}

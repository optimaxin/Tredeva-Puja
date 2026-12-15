import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { WaveDivider } from "@/components/ui/divider";
import { AppCta } from "@/components/home/app-cta";
import { caveat } from "@/components/home/caveat";
import { Hero } from "@/components/home/hero";
import { HowItWorks } from "@/components/home/how-it-works";
import { SacredMarquee } from "@/components/home/sacred-marquee";
import { Services } from "@/components/home/services";
import { Showcase } from "@/components/home/showcase";
import { Temples } from "@/components/home/temples";
import { routing } from "@/i18n/routing";
import { localeAlternates } from "@/lib/seo";
import { getAppUrl, SITE_NAME } from "@/lib/site";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "meta.home" });
  return {
    title: { absolute: t("title") },
    description: t("description"),
    alternates: localeAlternates(locale, "/"),
    openGraph: {
      title: t("title"),
      description: t("description"),
      url: `/${locale}`,
      locale: locale === "hi" ? "hi_IN" : "en_IN",
    },
  };
}

/**
 * Homepage (design.md §8.1). Dark and light sections alternate; heights vary (tall hero, a
 * sticky-scroll expansive "how it works", a compact stats strip / app CTA).
 *
 *   hero (dark) > services (ivory) > how it works (dark) > "what we bring" (ivory)
 *   > temples explainer (dark) > app coming soon (gold/cream, compact)
 */
export default async function HomePage({ params }: PageProps<"/[locale]">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  // Organization JSON-LD: real facts only (name + public URL). No contact details, no logo
  // URL and no social profiles until they exist.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: SITE_NAME,
    url: getAppUrl().origin,
  };

  return (
    <div className={caveat.variable}>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <Hero />
      <WaveDivider grain from="dark" to="ivory" shape={1} />
      <Services />
      <WaveDivider grain from="ivory" to="dark" shape={2} flip />
      <HowItWorks />
      <WaveDivider grain from="dark" to="ivory" shape={3} />
      <Showcase />
      <WaveDivider grain from="ivory" to="dark" shape={1} flip />
      <Temples />
      <SacredMarquee />
      <WaveDivider grain from="indigo" to="cream" shape={2} />
      <AppCta />
      <WaveDivider grain from="cream" to="dark" shape={1} />
    </div>
  );
}

import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import {
  AboutHero,
  AboutNever,
  AboutPrinciples,
  AboutStory,
} from "@/components/pages/about-sections";
import { routing } from "@/i18n/routing";
import { SHOW_SAMPLE_CONTENT } from "@/lib/sample-content";
import { localeAlternates, noIndex } from "@/lib/seo";
import { COMPANY_NAME } from "@/lib/brand";
import { getAppUrl, SITE_NAME } from "@/lib/site";

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/about">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "pages.about.meta" });
  // The page carries only principles (no sample data), so in production it is indexable.
  // Sample/staging builds stay noindex like every other page that can show sample content.
  return {
    title: t("title"),
    description: t("description"),
    ...(SHOW_SAMPLE_CONTENT
      ? { robots: noIndex }
      : { alternates: localeAlternates(locale, "/about") }),
  };
}

export default async function Page({ params }: PageProps<"/[locale]/about">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  // Only facts we can stand behind: the brand name, the legal owner shown in the footer, the URL.
  const jsonLd = {
    "@context": "https://schema.org",
    "@type": "Organization",
    name: SITE_NAME,
    url: getAppUrl().origin,
    parentOrganization: { "@type": "Organization", name: COMPANY_NAME },
  };

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{
          __html: JSON.stringify(jsonLd).replace(/</g, "\\u003c"),
        }}
      />
      <AboutHero />
      <AboutStory />
      <AboutPrinciples />
      <AboutNever />
    </>
  );
}

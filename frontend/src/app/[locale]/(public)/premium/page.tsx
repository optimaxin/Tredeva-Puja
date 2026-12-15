import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { Breadcrumbs } from "@/components/catalog/breadcrumbs";
import { JsonLd } from "@/components/catalog/json-ld";
import { PremiumView } from "@/components/subscriptions/premium-view";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import { routing } from "@/i18n/routing";
import { breadcrumbLd } from "@/lib/catalog/jsonld";
import { catalogMetadata } from "@/lib/catalog/metadata";
import { getAppUrl } from "@/lib/site";
import { getPlans } from "@/lib/subscriptions/api";

// ISR: the plans change rarely.
export const revalidate = 300;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/premium">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "premium.meta" });
  return catalogMetadata({
    locale,
    path: "/premium",
    title: t("title"),
    description: t("description"),
  });
}

export default async function Page({ params }: PageProps<"/[locale]/premium">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const [t, tb, plans] = await Promise.all([
    getTranslations({ locale, namespace: "premium.hero" }),
    getTranslations({ locale, namespace: "pages.breadcrumb" }),
    getPlans(),
  ]);
  const base = getAppUrl().origin;
  return (
    <>
      <JsonLd
        data={breadcrumbLd([
          { name: tb("home"), url: `${base}/${locale}` },
          { name: t("crumb"), url: `${base}/${locale}/premium` },
        ])}
      />
      <Section
        variant="dark"
        gradient
        pattern="mandala"
        patternPosition="right"
        glow="bottom-left"
        size="compact"
        underNav
        waveTo="ivory"
        waveShape={2}
        className="pb-24 md:pb-28"
        innerClassName="flex flex-col gap-8 pb-6"
      >
        <Breadcrumbs items={[{ label: t("crumb") }]} />
        <div className="enter flex max-w-3xl flex-col gap-5">
          <SectionHeading
            as="h1"
            size="h1"
            eyebrow={t("eyebrow")}
            title={t("title")}
            lead={t("lead")}
          />
        </div>
      </Section>
      <Section
        variant="ivory"
        size="compact"
        className="pb-24"
        innerClassName="flex flex-col gap-10"
      >
        <PremiumView plans={plans.status === "ok" ? plans.data : []} />
      </Section>
    </>
  );
}

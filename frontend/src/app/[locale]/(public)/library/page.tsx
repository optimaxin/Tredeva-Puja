import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { JsonLd } from "@/components/catalog/json-ld";
import { Breadcrumbs } from "@/components/catalog/breadcrumbs";
import { LibraryBrowser } from "@/components/library/library-browser";
import { Section } from "@/components/ui/section";
import { SectionHeading } from "@/components/ui/section-heading";
import { routing } from "@/i18n/routing";
import { getAllPujas, getDeities, getFestivals } from "@/lib/catalog/api";
import { breadcrumbLd } from "@/lib/catalog/jsonld";
import { catalogMetadata } from "@/lib/catalog/metadata";
import { getFirstVideoPage } from "@/lib/library/api";
import { getAppUrl } from "@/lib/site";

// ISR (5 min): metadata only; playback and anything per-user is fetched in the browser.
export const revalidate = 300;

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/library">): Promise<Metadata> {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const t = await getTranslations({ locale, namespace: "library.meta" });
  return catalogMetadata({
    locale,
    path: "/library",
    title: t("title"),
    description: t("description"),
  });
}

export default async function Page({ params }: PageProps<"/[locale]/library">) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const [t, tb, first, deities, festivals, pujas] = await Promise.all([
    getTranslations({ locale, namespace: "library.hero" }),
    getTranslations({ locale, namespace: "pages.breadcrumb" }),
    getFirstVideoPage(),
    getDeities(),
    getFestivals(),
    getAllPujas(),
  ]);
  const base = getAppUrl().origin;
  const taxon = (x: { slug: string; nameEn: string; nameHi: string }) => ({
    slug: x.slug,
    nameEn: x.nameEn,
    nameHi: x.nameHi,
  });

  return (
    <>
      <JsonLd
        data={breadcrumbLd([
          { name: tb("home"), url: `${base}/${locale}` },
          { name: t("crumb"), url: `${base}/${locale}/library` },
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
        <LibraryBrowser
          initial={first.status === "ok" ? first.data : null}
          deities={deities.items.map(taxon)}
          festivals={festivals.items.map(taxon)}
          pujas={pujas.map(taxon)}
        />
      </Section>
    </>
  );
}

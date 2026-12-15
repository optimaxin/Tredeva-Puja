import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound, permanentRedirect } from "next/navigation";
import { CatalogPujaDetail } from "@/components/catalog/catalog-detail";
import { JsonLd } from "@/components/catalog/json-ld";
import { routing } from "@/i18n/routing";
import { getPuja, getPujaSlugs, isRedirect } from "@/lib/catalog/api";
import { pickText, pujaName } from "@/lib/catalog/format";
import { breadcrumbLd, faqLd, pujaServiceLd } from "@/lib/catalog/jsonld";
import { catalogMetadata } from "@/lib/catalog/metadata";
import { getAppUrl, SITE_NAME } from "@/lib/site";

// ISR: pages for slugs published after the build render on first request, then refresh every 5 minutes.
export const revalidate = 300;
export const dynamicParams = true;

/** Pujas come from the catalog API (published only); an unknown slug is a localised 404. */
export async function generateStaticParams() {
  const slugs = [...new Set((await getPujaSlugs()).items.map((i) => i.slug))];
  return routing.locales.flatMap((locale) => slugs.map((slug) => ({ locale, slug })));
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/pujas/[slug]">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const live = await getPuja(slug);
  if (live.status === "ok" && !isRedirect(live.data)) {
    const p = live.data;
    const name = pujaName(p, locale);
    return catalogMetadata({
      locale,
      path: `/pujas/${p.slug}`,
      title: name,
      description: pickText(p.shortDescriptionEn, p.shortDescriptionHi, locale),
      imageUrl: p.imageUrl ?? `/api/og/puja/${p.slug}`,
    });
  }
  return {};
}

export default async function Page({ params }: PageProps<"/[locale]/pujas/[slug]">) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const live = await getPuja(slug);
  if (live.status === "ok") {
    if (isRedirect(live.data))
      permanentRedirect(`/${locale}/pujas/${live.data.redirectTo}`);
    const p = live.data;
    const tb = await getTranslations({ locale, namespace: "pages.breadcrumb" });
    const base = getAppUrl().origin;
    const name = pujaName(p, locale);
    const pageUrl = `${base}/${locale}/pujas/${p.slug}`;
    return (
      <>
        <JsonLd
          data={pujaServiceLd(p, locale, { page: pageUrl, site: base, brand: SITE_NAME })}
        />
        <JsonLd data={faqLd(p, locale)} />
        <JsonLd
          data={breadcrumbLd([
            { name: tb("home"), url: `${base}/${locale}` },
            { name: tb("pujas"), url: `${base}/${locale}/pujas` },
            { name, url: pageUrl },
          ])}
        />
        <CatalogPujaDetail
          puja={p}
          crumbs={[{ label: tb("pujas"), href: "/pujas" }, { label: name }]}
        />
      </>
    );
  }
  // A transient API failure must not be cached as a 404: throw so ISR keeps the last good page.
  if (live.status === "unavailable") throw new Error("Catalog API unavailable");
  notFound();
}

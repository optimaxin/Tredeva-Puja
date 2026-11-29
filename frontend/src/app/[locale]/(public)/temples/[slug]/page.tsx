import type { Metadata } from "next";
import { hasLocale } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { JsonLd } from "@/components/catalog/json-ld";
import { TempleDetailView } from "@/components/temples/temple-detail";
import { routing } from "@/i18n/routing";
import { getDeities } from "@/lib/catalog/api";
import { breadcrumbLd } from "@/lib/catalog/jsonld";
import { catalogMetadata } from "@/lib/catalog/metadata";
import { getTemple, getTempleOfferings } from "@/lib/temples/api";
import { pickName, templeName } from "@/lib/temples/format";
import { getAppUrl } from "@/lib/site";

// ISR (5 min). Temples published after the build render on first request, then refresh.
export const revalidate = 300;
export const dynamicParams = true;

export function generateStaticParams() {
  return [];
}

export async function generateMetadata({
  params,
}: PageProps<"/[locale]/temples/[slug]">): Promise<Metadata> {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) return {};
  const r = await getTemple(slug);
  if (r.status !== "ok") return {};
  const temple = r.data;
  const t = await getTranslations({ locale, namespace: "temples.detail" });
  const place = [temple.city, temple.state].filter(Boolean).join(", ");
  const own = pickName(temple.description ?? "", temple.descriptionHi, locale);
  return catalogMetadata({
    locale,
    path: `/temples/${temple.slug}`,
    title: t("metaTitle", { name: templeName(temple, locale), city: temple.city }),
    description: own || t("metaDescription", { name: templeName(temple, locale), place }),
  });
}

export default async function Page({ params }: PageProps<"/[locale]/temples/[slug]">) {
  const { locale, slug } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);

  const r = await getTemple(slug);
  if (r.status === "notfound") notFound();
  // A transient API failure must not be cached as a 404: throw so ISR keeps the last good page.
  if (r.status === "unavailable") throw new Error("Temples API unavailable");
  const temple = r.data;

  const [offerings, deities, tb] = await Promise.all([
    getTempleOfferings(slug),
    getDeities(),
    getTranslations({ locale, namespace: "pages.breadcrumb" }),
  ]);
  const base = getAppUrl().origin;
  const name = templeName(temple, locale);
  const pageUrl = `${base}/${locale}/temples/${temple.slug}`;

  return (
    <>
      <JsonLd
        data={breadcrumbLd([
          { name: tb("home"), url: `${base}/${locale}` },
          { name: tb("temples"), url: `${base}/${locale}/temples` },
          { name, url: pageUrl },
        ])}
      />
      {/* Real facts only: the name, the place and the description the temple's page itself shows. */}
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "HinduTemple",
          name,
          url: pageUrl,
          ...(temple.description
            ? { description: pickName(temple.description, temple.descriptionHi, locale) }
            : {}),
          address: {
            "@type": "PostalAddress",
            addressLocality: temple.city,
            ...(temple.state ? { addressRegion: temple.state } : {}),
            addressCountry: "IN",
          },
        }}
      />
      <TempleDetailView
        temple={temple}
        offerings={offerings}
        deities={deities.items}
        crumbs={[{ label: tb("temples"), href: "/temples" }, { label: name }]}
      />
    </>
  );
}

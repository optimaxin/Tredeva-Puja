import type { Locale } from "@/i18n/locales";
import { pickText, priceForSchema, pujaName } from "./format";
import type { PujaDetail } from "./types";

/** JSON for a <script type="application/ld+json">: `<` is escaped so content can never close the tag. */
export function jsonLdString(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}

export interface Crumb {
  name: string;
  /** Absolute URL. */
  url: string;
}

export function breadcrumbLd(crumbs: Crumb[]) {
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: crumbs.map((c, i) => ({
      "@type": "ListItem",
      position: i + 1,
      name: c.name,
      item: c.url,
    })),
  };
}

/**
 * Service markup for a puja. `offers` appears only when a price is set (it is a fact then); no rating or
 * review markup, because there are none to report.
 */
export function pujaServiceLd(
  puja: PujaDetail,
  locale: Locale | string,
  urls: { page: string; site: string; brand: string },
) {
  const offers = puja.modes
    .filter((m) => m.basePricePaise !== null)
    .map((m) => ({
      "@type": "Offer",
      price: priceForSchema(m.basePricePaise as number),
      priceCurrency: "INR",
      availability: "https://schema.org/InStock",
      url: urls.page,
      name: m.mode === "online" ? "Online (live video)" : "At your home",
    }));
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    name: pujaName(puja, locale),
    description: pickText(puja.shortDescriptionEn, puja.shortDescriptionHi, locale),
    serviceType: puja.category ? pujaName(puja.category, locale) : "Puja",
    inLanguage: locale,
    areaServed: { "@type": "Country", name: "India" },
    provider: { "@type": "Organization", name: urls.brand, url: urls.site },
    url: urls.page,
    ...(puja.imageUrl ? { image: puja.imageUrl } : {}),
    ...(offers.length ? { offers: offers.length === 1 ? offers[0] : offers } : {}),
  };
}

export function faqLd(puja: PujaDetail, locale: Locale | string) {
  if (puja.faqs.length === 0) return null;
  return {
    "@context": "https://schema.org",
    "@type": "FAQPage",
    mainEntity: puja.faqs.map((f) => ({
      "@type": "Question",
      name: pickText(f.qEn, f.qHi, locale),
      acceptedAnswer: { "@type": "Answer", text: pickText(f.aEn, f.aHi, locale) },
    })),
  };
}

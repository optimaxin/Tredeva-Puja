import { describe, expect, it } from "vitest";
import { breadcrumbLd, faqLd, jsonLdString, pujaServiceLd } from "./jsonld";
import type { PujaDetail } from "./types";

const puja: PujaDetail = {
  id: "1",
  slug: "ganesh-puja",
  nameEn: "Ganesh Puja",
  nameHi: "गणेश पूजा",
  shortDescriptionEn: "Begin well.",
  shortDescriptionHi: "शुभ आरंभ।",
  imageUrl: null,
  category: { slug: "everyday", nameEn: "Everyday", nameHi: "दैनिक" },
  deity: null,
  modes: [
    { mode: "offline", durationMinutes: 90, basePricePaise: 250000 },
    { mode: "online", durationMinutes: 60, basePricePaise: null },
  ],
  fromPricePaise: 250000,
  descriptionEn: null,
  descriptionHi: null,
  benefitsEn: [],
  benefitsHi: [],
  faqs: [{ qEn: "How long?", qHi: "कितना समय?", aEn: "90 min", aHi: "90 मिनट" }],
  aliases: [],
  related: [],
  publishedAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-02T00:00:00.000Z",
};
const urls = {
  page: "https://x.test/en/pujas/ganesh-puja",
  site: "https://x.test",
  brand: "Tredeva Puja",
};

describe("jsonLdString", () => {
  it("escapes < so content cannot close the script tag", () => {
    expect(jsonLdString({ a: "</script><b>" })).not.toContain("</script>");
  });
});

describe("breadcrumbLd", () => {
  it("numbers the crumbs from 1", () => {
    const ld = breadcrumbLd([
      { name: "Home", url: "https://x.test/en" },
      { name: "Pujas", url: "https://x.test/en/pujas" },
    ]);
    expect(ld.itemListElement.map((i) => i.position)).toEqual([1, 2]);
  });
});

describe("pujaServiceLd", () => {
  it("emits an offer only for priced modes", () => {
    const ld = pujaServiceLd(puja, "en", urls) as { offers?: { price: string } };
    expect(ld.offers?.price).toBe("2500");
  });
  it("omits offers when nothing is priced, and never emits ratings", () => {
    const ld = pujaServiceLd(
      {
        ...puja,
        modes: [{ mode: "offline", durationMinutes: 90, basePricePaise: null }],
      },
      "hi",
      urls,
    );
    expect(ld).not.toHaveProperty("offers");
    expect(ld).not.toHaveProperty("aggregateRating");
    expect(ld.name).toBe("गणेश पूजा");
  });
});

describe("faqLd", () => {
  it("is null without FAQs and localised with them", () => {
    expect(faqLd({ ...puja, faqs: [] }, "en")).toBeNull();
    const ld = faqLd(puja, "hi");
    expect(ld?.mainEntity[0]?.name).toBe("कितना समय?");
  });
});

import { screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import type { FestivalSummary, PujaDetail, PujaSummary } from "@/lib/catalog/types";
import { CatalogListing } from "./catalog-listing";
import { CatalogPujaDetail } from "./catalog-detail";
import { FestivalList } from "./festival-list";

vi.mock("./puja-search", () => ({ PujaSearch: () => <div data-testid="search" /> }));

const summary = (over: Partial<PujaSummary> = {}): PujaSummary => ({
  id: "1",
  slug: "ganesh-puja",
  nameEn: "Ganesh Puja",
  nameHi: "गणेश पूजा",
  shortDescriptionEn: "Begin well.",
  shortDescriptionHi: "शुभ आरंभ।",
  imageUrl: null,
  category: { slug: "everyday", nameEn: "Everyday", nameHi: "दैनिक" },
  deity: null,
  modes: [{ mode: "offline", durationMinutes: 90, basePricePaise: 250000 }],
  fromPricePaise: 250000,
  ...over,
});

const detail = (over: Partial<PujaDetail> = {}): PujaDetail => ({
  ...summary(),
  descriptionEn: "First paragraph.\n\nSecond paragraph.",
  descriptionHi: null,
  benefitsEn: ["A calm hour"],
  benefitsHi: [],
  faqs: [
    {
      qEn: "How long?",
      qHi: "कितना समय?",
      aEn: "About 90 minutes.",
      aHi: "लगभग 90 मिनट।",
    },
  ],
  aliases: [],
  related: [
    summary({
      id: "2",
      slug: "lakshmi-puja",
      nameEn: "Lakshmi Puja",
      nameHi: "लक्ष्मी पूजा",
    }),
  ],
  publishedAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-02T00:00:00.000Z",
  ...over,
});

describe("CatalogListing", () => {
  it("links each card to its page and shows the from-price", () => {
    renderWithIntl(
      <CatalogListing
        eyebrow="E"
        title="Pujas"
        crumbs={[{ label: "Pujas" }]}
        items={[summary()]}
      />,
    );
    expect(screen.getByRole("link", { name: "Ganesh Puja" })).toHaveAttribute(
      "href",
      "/pujas/ganesh-puja",
    );
    expect(screen.getByText("From ₹2,500")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "Pujas" })).toBeInTheDocument();
  });

  it("renders Hindi names and prices in the Hindi locale", () => {
    renderWithIntl(
      <CatalogListing
        eyebrow="E"
        title="पूजाएँ"
        crumbs={[{ label: "पूजाएँ" }]}
        items={[summary()]}
      />,
      { locale: "hi" },
    );
    expect(screen.getByRole("link", { name: "गणेश पूजा" })).toBeInTheDocument();
  });

  it("shows an honest empty state instead of an empty grid", () => {
    renderWithIntl(<CatalogListing eyebrow="E" title="Pujas" crumbs={[]} items={[]} />);
    expect(screen.getByText("No pujas here yet")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /puja/i })).toBeNull();
  });

  it("offers search and taxonomy chips on the main page, marking the current one", () => {
    const tax = (slug: string, n: number) => ({
      id: slug,
      slug,
      nameEn: slug,
      nameHi: slug,
      descriptionEn: null,
      descriptionHi: null,
      imageUrl: null,
      pujaCount: n,
    });
    renderWithIntl(
      <CatalogListing
        eyebrow="E"
        title="Pujas"
        crumbs={[]}
        items={[summary()]}
        showSearch
        categories={[tax("everyday", 3)]}
        deities={[tax("ganesh", 2)]}
        activeSlug="ganesh"
      />,
    );
    expect(screen.getByTestId("search")).toBeInTheDocument();
    const nav = screen.getByRole("navigation", { name: "Browse the collection" });
    expect(within(nav).getByRole("link", { name: "everyday (3)" })).toHaveAttribute(
      "href",
      "/puja-category/everyday",
    );
    expect(within(nav).getByRole("link", { name: "ganesh (2)" })).toHaveAttribute(
      "aria-current",
      "page",
    );
  });
});

describe("CatalogPujaDetail", () => {
  it("shows both modes, benefits, FAQ, related pujas and a Book link for a priced puja", () => {
    renderWithIntl(
      <CatalogPujaDetail
        puja={detail({
          modes: [
            { mode: "offline", durationMinutes: 90, basePricePaise: 250000 },
            { mode: "online", durationMinutes: 60, basePricePaise: null },
          ],
        })}
        crumbs={[{ label: "Pujas", href: "/pujas" }, { label: "Ganesh Puja" }]}
      />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Ganesh Puja" }),
    ).toBeInTheDocument();
    expect(screen.getByText("At your home")).toBeInTheDocument();
    expect(screen.getByText("Online, live video")).toBeInTheDocument();
    expect(screen.getByText("Price to be announced")).toBeInTheDocument();
    expect(screen.getByText("First paragraph.")).toBeInTheDocument();
    expect(screen.getByText("Second paragraph.")).toBeInTheDocument();
    expect(screen.getByText("A calm hour")).toBeInTheDocument();
    expect(screen.getByText("How long?")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Lakshmi Puja" })).toBeInTheDocument();
    // A priced mode makes it bookable: a real link to the booking flow, no "opens soon" note.
    const book = screen.getAllByRole("link", { name: "Book this puja" });
    expect(book[0]).toHaveAttribute("href", "/pujas/ganesh-puja/book");
    expect(screen.queryByText("Booking opens soon")).toBeNull();
  });

  it("keeps the booking-soon note and offers no Book link while no mode is priced", () => {
    renderWithIntl(
      <CatalogPujaDetail
        puja={detail({
          fromPricePaise: null,
          modes: [{ mode: "offline", durationMinutes: 90, basePricePaise: null }],
        })}
        crumbs={[{ label: "Pujas", href: "/pujas" }, { label: "Ganesh Puja" }]}
      />,
    );
    expect(screen.getByText("Booking opens soon")).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: /book/i })).toBeNull();
  });

  it("falls back to English text for a field with no Hindi, and never renders HTML", () => {
    renderWithIntl(
      <CatalogPujaDetail
        puja={detail({
          descriptionEn: "<img src=x onerror=alert(1)>",
          descriptionHi: null,
        })}
        crumbs={[{ label: "Ganesh Puja" }]}
      />,
      { locale: "hi" },
    );
    expect(screen.getByText("<img src=x onerror=alert(1)>")).toBeInTheDocument();
    expect(document.querySelector("img[src='x']")).toBeNull();
    expect(
      screen.getByRole("heading", { level: 1, name: "गणेश पूजा" }),
    ).toBeInTheDocument();
  });

  it("omits sections that have no content", () => {
    renderWithIntl(
      <CatalogPujaDetail
        puja={detail({ descriptionEn: null, benefitsEn: [], faqs: [], related: [] })}
        crumbs={[{ label: "Ganesh Puja" }]}
      />,
    );
    expect(screen.queryByText("About this puja")).toBeNull();
    expect(screen.queryByText("Questions")).toBeNull();
    expect(screen.queryByText("Related pujas")).toBeNull();
  });
});

describe("FestivalList", () => {
  const festival: FestivalSummary = {
    id: "f1",
    slug: "diwali",
    nameEn: "Diwali",
    nameHi: "दीवाली",
    descriptionEn: "Festival of lights.",
    descriptionHi: null,
    startsOn: "2026-11-08",
    endsOn: "2026-11-12",
    imageUrl: null,
  };
  it("lists festivals with their date range and a link to the page", () => {
    renderWithIntl(<FestivalList items={[festival]} crumbs={[{ label: "Festivals" }]} />);
    expect(screen.getByRole("link", { name: "Diwali" })).toHaveAttribute(
      "href",
      "/festivals/diwali",
    );
    expect(screen.getByText("8 – 12 Nov 2026")).toBeInTheDocument();
  });
  it("has an empty state", () => {
    renderWithIntl(<FestivalList items={[]} crumbs={[]} />);
    expect(screen.getByText("No festivals listed yet")).toBeInTheDocument();
  });
});

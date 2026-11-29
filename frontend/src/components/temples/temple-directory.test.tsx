import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { TempleSummary } from "@/lib/temples/types";
import { renderWithIntl } from "@/test/intl";
import { TempleDetailView } from "./temple-detail";
import { TempleDirectory } from "./temple-directory";

const t = (over: Partial<TempleSummary>): TempleSummary => ({
  id: "t1",
  slug: "kashi",
  name: "Kashi Vishwanath",
  nameHi: "काशी विश्वनाथ",
  legalName: "Shri Kashi Trust",
  images: [],
  latitude: null,
  longitude: null,
  city: "Varanasi",
  state: "Uttar Pradesh",
  deitySlugs: ["shiva"],
  description: "A jyotirlinga",
  descriptionHi: null,
  ...over,
});
const temples = [
  t({}),
  t({
    id: "t2",
    slug: "mahakal",
    name: "Mahakaleshwar",
    nameHi: null,
    city: "Ujjain",
    state: "Madhya Pradesh",
    description: null,
  }),
  t({
    id: "t3",
    slug: "hanuman-garhi",
    name: "Hanuman Garhi",
    nameHi: null,
    city: "Ayodhya",
    deitySlugs: ["hanuman"],
    description: null,
  }),
];
const deities = [
  { slug: "shiva", nameEn: "Shiva", nameHi: "शिव" },
  { slug: "hanuman", nameEn: "Hanuman", nameHi: "हनुमान" },
];

describe("TempleDirectory", () => {
  it("lists every temple it was given, with links to the detail pages", () => {
    renderWithIntl(<TempleDirectory temples={temples} deities={deities} />);
    expect(screen.getByText("3 temples")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Kashi Vishwanath" })).toHaveAttribute(
      "href",
      "/temples/kashi",
    );
    expect(screen.getByRole("link", { name: "Mahakaleshwar" })).toHaveAttribute(
      "href",
      "/temples/mahakal",
    );
  });

  it("filters by city, by deity and by a search box, without any API call", async () => {
    const user = userEvent.setup();
    renderWithIntl(<TempleDirectory temples={temples} deities={deities} />);
    await user.selectOptions(screen.getByLabelText("City"), "Ujjain");
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(1);
    expect(screen.getByText("1 temple")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("City"), "");
    await user.selectOptions(screen.getByLabelText("Deity"), "hanuman");
    expect(screen.getByRole("link", { name: "Hanuman Garhi" })).toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Kashi Vishwanath" })).toBeNull();
    await user.selectOptions(screen.getByLabelText("Deity"), "");
    await user.type(screen.getByLabelText("Search"), "jyotir");
    expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(1);
    expect(screen.getByRole("link", { name: "Kashi Vishwanath" })).toBeInTheDocument();
  });

  it("says nothing matches, and does not invent a temple", async () => {
    const user = userEvent.setup();
    renderWithIntl(<TempleDirectory temples={temples} deities={deities} />);
    await user.type(screen.getByLabelText("Search"), "zzzz");
    expect(screen.getByTestId("temples-no-match")).toHaveTextContent(
      "No temple matches.",
    );
    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });

  it("shows Hindi names and deity labels in Hindi", () => {
    renderWithIntl(<TempleDirectory temples={temples} deities={deities} />, {
      locale: "hi",
    });
    expect(screen.getByRole("link", { name: "काशी विश्वनाथ" })).toBeInTheDocument();
    expect(screen.getAllByText("शिव").length).toBeGreaterThan(0);
  });
});

describe("TempleDetailView", () => {
  const offering = (over = {}) => ({
    id: "o1",
    slug: "flowers",
    name: "Flowers",
    nameHi: null,
    description: "Fresh garlands",
    descriptionHi: null,
    amountPaise: 25_100,
    minPaise: 25_100,
    maxPaise: 25_100,
    sort: 0,
    ...over,
  });

  it("shows the offerings with amounts and a link into the checkout for that temple and offering", () => {
    renderWithIntl(
      <TempleDetailView
        temple={temples[0]!}
        deities={deities}
        crumbs={[{ label: "Temples", href: "/temples" }, { label: "Kashi Vishwanath" }]}
        offerings={[
          offering(),
          offering({
            id: "o2",
            name: "Donation",
            amountPaise: null,
            minPaise: 10_100,
            maxPaise: 500_000,
          }),
        ]}
      />,
    );
    const flowers = screen.getByTestId("offering-o1");
    expect(within(flowers).getByText("₹251")).toBeInTheDocument();
    expect(
      within(flowers).getByRole("link", { name: "Make this offering" }),
    ).toHaveAttribute("href", "/chadava/offer?temple=kashi&offering=o1");
    expect(
      within(screen.getByTestId("offering-o2")).getByText("Your amount, ₹101 to ₹5,000"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { level: 1, name: "Kashi Vishwanath" }),
    ).toBeInTheDocument();
  });

  it("says so when the temple has no offerings, and shows no private data", () => {
    renderWithIntl(
      <TempleDetailView
        temple={temples[0]!}
        deities={deities}
        crumbs={[{ label: "Kashi Vishwanath" }]}
        offerings={[]}
      />,
    );
    expect(screen.getByTestId("no-offerings")).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(
      /bank|IFSC|account number|linked account/i,
    );
  });
});

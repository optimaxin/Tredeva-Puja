import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import type { AdminOffering } from "@/lib/temples/types";
import { renderWithIntl } from "@/test/intl";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
  usePathname: () => "/admin/temples/t1/offerings",
}));

import { TempleOfferingsAdmin, draftToFields } from "./temple-offerings-admin";

const offering = (over: Partial<AdminOffering> = {}): AdminOffering => ({
  id: "o1",
  slug: "flowers",
  name: "Flowers",
  nameHi: null,
  description: null,
  descriptionHi: null,
  amountPaise: 25_100,
  minPaise: 25_100,
  maxPaise: 25_100,
  isActive: true,
  sort: 0,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  ...over,
});

const draft = {
  name: "Donation",
  nameHi: "",
  slug: "donation",
  description: "",
  descriptionHi: "",
  kind: "custom" as const,
  amount: "",
  min: "101",
  max: "5,000",
  sort: "1",
  isActive: true,
};

describe("draftToFields", () => {
  it("sends a fixed amount in paise and NO min/max (the API pins them and refuses both)", () => {
    const r = draftToFields({ ...draft, kind: "fixed", amount: "251" });
    expect(r).toMatchObject({ ok: true, fields: { amountPaise: 25_100 } });
    if (r.ok) {
      expect("minPaise" in r.fields).toBe(false);
      expect("maxPaise" in r.fields).toBe(false);
    }
  });
  it("sends a custom offering with null amount and a range", () => {
    expect(draftToFields(draft)).toMatchObject({
      ok: true,
      fields: {
        amountPaise: null,
        minPaise: 10_100,
        maxPaise: 500_000,
        slug: "donation",
        sort: 1,
      },
    });
  });
  it("names the first problem", () => {
    expect(draftToFields({ ...draft, name: " " })).toEqual({
      ok: false,
      problem: "name",
    });
    expect(draftToFields({ ...draft, slug: "Bad Slug" })).toEqual({
      ok: false,
      problem: "slug",
    });
    expect(draftToFields({ ...draft, min: "5000", max: "101" })).toEqual({
      ok: false,
      problem: "range",
    });
    expect(draftToFields({ ...draft, kind: "fixed", amount: "" })).toEqual({
      ok: false,
      problem: "amount",
    });
    expect(draftToFields({ ...draft, sort: "x" })).toEqual({
      ok: false,
      problem: "sort",
    });
  });
});

describe("TempleOfferingsAdmin", () => {
  function setup() {
    const api = {
      temples: {
        get: vi.fn().mockResolvedValue({
          id: "t1",
          slug: "kashi",
          name: "Kashi Temple",
          legalName: "Trust",
          status: "active",
        }),
      },
      offerings: {
        list: vi.fn().mockResolvedValue({
          items: [
            offering(),
            offering({
              id: "o2",
              name: "Donation",
              amountPaise: null,
              minPaise: 10_100,
              maxPaise: 500_000,
              isActive: false,
            }),
          ],
        }),
        create: vi.fn().mockResolvedValue(offering()),
        update: vi.fn().mockResolvedValue(offering()),
        remove: vi.fn().mockResolvedValue(undefined),
      },
    };
    renderWithIntl(<TempleOfferingsAdmin id="t1" api={api as never} />);
    return api;
  }

  it("lists fixed and custom offerings and creates one", async () => {
    const user = userEvent.setup();
    const api = setup();
    expect(await screen.findByTestId("offering-o1")).toHaveTextContent("₹251");
    expect(screen.getByTestId("offering-o2")).toHaveTextContent("Custom, ₹101 to ₹5,000");
    await user.click(screen.getByRole("button", { name: "New offering" }));
    const form = screen.getByTestId("offering-new");
    await user.type(form.querySelector("input")!, "Prasad");
    await user.type(screen.getByLabelText(/^Amount \(₹\)/), "501");
    await user.click(screen.getByRole("button", { name: "Create offering" }));
    await waitFor(() => expect(api.offerings.create).toHaveBeenCalled());
    expect(api.offerings.create.mock.calls[0]![1]).toMatchObject({
      name: "Prasad",
      slug: "prasad",
      amountPaise: 50_100,
    });
  });

  it("deleting asks for confirmation first", async () => {
    const user = userEvent.setup();
    const api = setup();
    const card = await screen.findByTestId("offering-o1");
    await user.click(card.querySelector("button:last-of-type")!);
    expect(api.offerings.remove).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Yes, delete" }));
    await waitFor(() => expect(api.offerings.remove).toHaveBeenCalledWith("t1", "o1"));
  });
});

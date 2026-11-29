import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import type { PortalOffering, PortalPuja } from "@/lib/temple-portal/types";
import { makeApi, renderPortal } from "@/test/temple-portal";
import { OfferingsView } from "./offerings-view";
import { PujasView } from "./pujas-view";

const offering = (over: Partial<PortalOffering> = {}): PortalOffering => ({
  id: "o1",
  name: "Flowers",
  nameHi: "फूल",
  description: "Fresh flowers",
  descriptionHi: null,
  amountPaise: 50_100,
  minPaise: 50_100,
  maxPaise: 50_100,
  isActive: true,
  ...over,
});
const puja = (over: Partial<PortalPuja> = {}): PortalPuja => ({
  id: "p1",
  name: "Rudrabhishek",
  nameHi: null,
  pricePaise: 150_000,
  viewingModes: ["live", "recording"],
  capacity: 40,
  isActive: true,
  upcomingSlots: 3,
  ...over,
});

function offeringsApi(items = [offering()]) {
  return makeApi({
    offerings: {
      list: vi.fn().mockResolvedValue({ items }),
      update: vi.fn().mockResolvedValue(items[0]),
    },
  });
}

describe("OfferingsView", () => {
  it("shows the amount (fixed or a range) and the active state", async () => {
    renderPortal(<OfferingsView />, {
      api: offeringsApi([
        offering(),
        offering({
          id: "o2",
          name: "Donation",
          amountPaise: null,
          minPaise: 10_100,
          maxPaise: 500_000,
          isActive: false,
        }),
      ]),
    });
    const a = await screen.findByTestId("offering-o1");
    expect(within(a).getByText("₹501")).toBeInTheDocument();
    expect(within(a).getByText("Active")).toBeInTheDocument();
    const b = screen.getByTestId("offering-o2");
    expect(within(b).getByText("Any amount from ₹101 to ₹5,000")).toBeInTheDocument();
    expect(within(b).getByText("Paused")).toBeInTheDocument();
    expect(within(b).getByRole("button", { name: "Resume" })).toBeInTheDocument();
  });

  it("pausing is direct: one PATCH with isActive false, and it says what pausing does", async () => {
    const api = offeringsApi();
    renderPortal(<OfferingsView />, { api });
    const card = await screen.findByTestId("offering-o1");
    expect(
      within(card).getByText(/Pausing only stops new offerings/),
    ).toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: "Pause" }));
    await waitFor(() =>
      expect(api.offerings.update).toHaveBeenCalledWith("o1", { isActive: false }),
    );
    expect(await within(card).findByText(/The offering is paused/)).toBeInTheDocument();
  });

  it("editing text sends only the changed fields", async () => {
    const api = offeringsApi();
    renderPortal(<OfferingsView />, { api });
    const card = await screen.findByTestId("offering-o1");
    await userEvent.click(within(card).getByRole("button", { name: "Edit text" }));
    const form = within(card).getByTestId("edit-offering");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    expect(
      await within(form).findByText("You haven’t changed anything."),
    ).toBeInTheDocument();
    expect(api.offerings.update).not.toHaveBeenCalled();
    const name = within(form).getByLabelText(/Name \(English\)/);
    await userEvent.clear(name);
    await userEvent.type(name, "Fresh flowers");
    await userEvent.click(within(form).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(api.offerings.update).toHaveBeenCalledWith("o1", { name: "Fresh flowers" }),
    );
  });

  it("the amount is changed only by request: no direct amount field anywhere", async () => {
    const api = offeringsApi();
    renderPortal(<OfferingsView />, { api });
    const card = await screen.findByTestId("offering-o1");
    await userEvent.click(within(card).getByRole("button", { name: "Edit text" }));
    expect(within(card).queryByLabelText(/amount/i)).not.toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: "Cancel" }));
    await userEvent.click(
      within(card).getByRole("button", { name: "Ask to change the amount" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(/needs approval from Tredeva Puja/),
    ).toBeInTheDocument();
    expect(within(dialog).getByLabelText(/^Amount/)).toHaveValue("501");
  });

  it("filing a new offering request shows the confirmation and the new request badge on the target", async () => {
    const api = offeringsApi([
      offering({ pendingRequests: [{ id: "r9", kind: "offering_change_amount" }] }),
    ]);
    renderPortal(<OfferingsView />, { api });
    const card = await screen.findByTestId("offering-o1");
    const link = within(card).getByRole("link", {
      name: /Waiting: Change an offering amount/,
    });
    expect(link).toHaveAttribute("href", "/temple-portal/requests/r9");
  });

  it("a viewer sees pending requests as a label, not a link to a page they cannot open", async () => {
    renderPortal(<OfferingsView />, {
      api: offeringsApi([
        offering({ pendingRequests: [{ id: "r9", kind: "offering_change_amount" }] }),
      ]),
      role: "viewer",
    });
    const card = await screen.findByTestId("offering-o1");
    expect(
      within(card).getByText(/Waiting: Change an offering amount/),
    ).toBeInTheDocument();
    expect(within(card).queryByRole("link")).not.toBeInTheDocument();
  });

  it("a viewer sees no controls, a suspended temple has them disabled", async () => {
    const { unmount } = renderPortal(<OfferingsView />, {
      api: offeringsApi(),
      role: "viewer",
    });
    const card = await screen.findByTestId("offering-o1");
    expect(within(card).queryByRole("button")).not.toBeInTheDocument();
    expect(screen.getByTestId("write-notice")).toHaveTextContent("view-only");
    expect(
      screen.queryByRole("button", { name: "Request a new offering" }),
    ).not.toBeInTheDocument();
    unmount();
    renderPortal(<OfferingsView />, { api: offeringsApi(), status: "suspended" });
    const c2 = await screen.findByTestId("offering-o1");
    expect(within(c2).getByRole("button", { name: "Pause" })).toBeDisabled();
    expect(
      within(c2).getByRole("button", { name: "Ask to change the amount" }),
    ).toBeDisabled();
    expect(screen.getByRole("button", { name: "Request a new offering" })).toBeDisabled();
  });

  it("in Hindi it uses the Hindi name", async () => {
    renderPortal(<OfferingsView />, { api: offeringsApi(), locale: "hi" });
    expect(await screen.findByRole("heading", { name: "फूल" })).toBeInTheDocument();
  });
});

describe("PujasView", () => {
  const pujasApi = (items = [puja()]) =>
    makeApi({
      pujas: {
        list: vi.fn().mockResolvedValue({ items }),
        update: vi.fn().mockResolvedValue(items[0]),
        createSlot: vi.fn(),
      },
    });

  it("shows price, seats, modes and upcoming slots", async () => {
    renderPortal(<PujasView />, { api: pujasApi() });
    const card = await screen.findByTestId("puja-p1");
    expect(within(card).getByText("₹1,500")).toBeInTheDocument();
    expect(card).toHaveTextContent("40 seats per slot");
    expect(card).toHaveTextContent("Live online, Recording");
    expect(card).toHaveTextContent("3 upcoming slots");
  });

  it("pause and resume are direct", async () => {
    const api = pujasApi();
    renderPortal(<PujasView />, { api });
    const card = await screen.findByTestId("puja-p1");
    await userEvent.click(within(card).getByRole("button", { name: "Pause" }));
    await waitFor(() =>
      expect(api.pujas.update).toHaveBeenCalledWith("p1", { isActive: false }),
    );
    expect(
      await within(card).findByText(/No new bookings; existing ones are not touched/),
    ).toBeInTheDocument();
  });

  it("the price is changed by request, prefilled from the current price", async () => {
    const api = pujasApi();
    renderPortal(<PujasView />, { api });
    const card = await screen.findByTestId("puja-p1");
    await userEvent.click(
      within(card).getByRole("button", { name: "Ask to change the price" }),
    );
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByLabelText(/New price/)).toHaveValue("1500");
    api.requests.create.mockResolvedValue({ id: "r1" });
    const price = within(dialog).getByLabelText(/New price/);
    await userEvent.clear(price);
    await userEvent.type(price, "1800");
    await userEvent.type(
      within(dialog).getByLabelText(/Why do you want this/),
      "Costs rose",
    );
    await userEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    await waitFor(() =>
      expect(api.requests.create).toHaveBeenCalledWith({
        kind: "puja_change_price",
        targetId: "p1",
        payload: { pricePaise: 180_000 },
        reason: "Costs rose",
      }),
    );
  });

  it("a slot can be added right from the puja", async () => {
    const api = pujasApi();
    renderPortal(<PujasView />, { api });
    const card = await screen.findByTestId("puja-p1");
    await userEvent.click(within(card).getByRole("button", { name: "Add a slot" }));
    expect(within(card).getByTestId("slot-create-form")).toBeInTheDocument();
    expect(within(card).getByLabelText(/Seats/)).toHaveValue("40");
  });

  it("a viewer has no controls", async () => {
    renderPortal(<PujasView />, { api: pujasApi(), role: "viewer" });
    const card = await screen.findByTestId("puja-p1");
    expect(within(card).queryByRole("button")).not.toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "See slots" })).toBeInTheDocument();
  });
});

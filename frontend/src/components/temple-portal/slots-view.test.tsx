import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import type { PortalPuja, PortalSlot } from "@/lib/temple-portal/types";
import { makeApi, renderPortal } from "@/test/temple-portal";
import { RosterView, SlotsView } from "./slots-view";

const future = (days: number, hour = 1) =>
  new Date(Date.now() + days * 86_400_000 + hour * 3_600_000).toISOString();

const slot = (over: Partial<PortalSlot> = {}): PortalSlot => ({
  id: "s1",
  templePujaId: "p1",
  pujaName: "Rudrabhishek",
  startsAt: future(3),
  endsAt: future(3, 2),
  capacity: 20,
  booked: 5,
  status: "open",
  hasStream: false,
  hasRecording: false,
  ...over,
});
const puja: PortalPuja = {
  id: "p1",
  name: "Rudrabhishek",
  nameHi: null,
  pricePaise: 150_000,
  viewingModes: ["live"],
  capacity: 50,
  isActive: true,
  upcomingSlots: 1,
};

function setup(
  role: "owner" | "manager" | "viewer" = "manager",
  status: "active" | "suspended" = "active",
  slots = [slot()],
) {
  const api = makeApi({
    slots: {
      list: vi.fn().mockResolvedValue({ items: slots }),
      update: vi.fn().mockResolvedValue(slots[0]),
      roster: vi.fn(),
    },
    pujas: {
      list: vi.fn().mockResolvedValue({ items: [puja] }),
      update: vi.fn(),
      createSlot: vi.fn().mockResolvedValue(slot({ id: "new" })),
    },
  });
  renderPortal(<SlotsView />, { api, role, status });
  return api;
}

describe("SlotsView, role-aware", () => {
  it("a manager sees the decisions on an open slot", async () => {
    setup("manager");
    const card = await screen.findByTestId("slot-s1");
    expect(within(card).getByText("5 of 20 seats booked (15 left)")).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: "Devotee list" })).toBeInTheDocument();
    for (const name of [
      "Close slot",
      "Change seats",
      "Stream and recording links",
      "Ask to cancel",
    ]) {
      expect(within(card).getByRole("button", { name })).toBeInTheDocument();
    }
    expect(screen.getByRole("button", { name: "Add a slot" })).toBeEnabled();
    expect(screen.queryByTestId("write-notice")).not.toBeInTheDocument();
  });

  it("a viewer sees the slot and an explanation, with no decision controls", async () => {
    setup("viewer");
    const card = await screen.findByTestId("slot-s1");
    expect(within(card).getByRole("link", { name: "Devotee list" })).toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: "Close slot" }),
    ).not.toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: "Change seats" }),
    ).not.toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: "Ask to cancel" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Add a slot" })).not.toBeInTheDocument();
    expect(screen.getByTestId("write-notice")).toHaveTextContent("view-only access");
  });

  it("a suspended temple explains why nothing can change and disables adding", async () => {
    setup("manager", "suspended");
    const card = await screen.findByTestId("slot-s1");
    expect(screen.getByTestId("suspended-banner")).toHaveTextContent(
      "This temple is suspended",
    );
    expect(screen.getByTestId("write-notice")).toHaveTextContent("suspended");
    expect(
      within(card).queryByRole("button", { name: "Close slot" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add a slot" })).toBeDisabled();
  });

  it("a cancelled or finished slot offers no changes", async () => {
    setup("manager", "active", [slot({ status: "cancelled" })]);
    const card = await screen.findByTestId("slot-s1");
    expect(
      within(card).queryByRole("button", { name: "Close slot" }),
    ).not.toBeInTheDocument();
    expect(
      within(card).queryByRole("button", { name: "Ask to cancel" }),
    ).not.toBeInTheDocument();
  });

  it("closing sends status closed", async () => {
    const api = setup();
    const card = await screen.findByTestId("slot-s1");
    await userEvent.click(within(card).getByRole("button", { name: "Close slot" }));
    await waitFor(() =>
      expect(api.slots.update).toHaveBeenCalledWith("s1", { status: "closed" }),
    );
    expect(await within(card).findByText(/The slot is closed/)).toBeInTheDocument();
  });

  it("a closed slot that has not started can be reopened", async () => {
    const api = setup("manager", "active", [slot({ status: "closed" })]);
    await userEvent.click(await screen.findByRole("button", { name: "Reopen slot" }));
    await waitFor(() =>
      expect(api.slots.update).toHaveBeenCalledWith("s1", { status: "open" }),
    );
  });

  it("changing seats below the booked count is refused on the form, without a request", async () => {
    const api = setup();
    const card = await screen.findByTestId("slot-s1");
    await userEvent.click(within(card).getByRole("button", { name: "Change seats" }));
    const input = within(card).getByLabelText("Seats");
    await userEvent.clear(input);
    await userEvent.type(input, "3");
    await userEvent.click(within(card).getByRole("button", { name: "Save seats" }));
    expect(await within(card).findByText(/already 5 seats booked/)).toBeInTheDocument();
    expect(api.slots.update).not.toHaveBeenCalled();
    await userEvent.clear(input);
    await userEvent.type(input, "30");
    await userEvent.click(within(card).getByRole("button", { name: "Save seats" }));
    await waitFor(() =>
      expect(api.slots.update).toHaveBeenCalledWith("s1", { capacity: 30 }),
    );
  });

  it("setting a stream link sends the pasted https URL; removing sends null", async () => {
    const api = setup("manager", "active", [slot({ hasStream: true })]);
    const card = await screen.findByTestId("slot-s1");
    await userEvent.click(
      within(card).getByRole("button", { name: "Stream and recording links" }),
    );
    await userEvent.type(
      within(card).getByLabelText("Live stream link"),
      "https://www.youtube.com/live/abcDEF12345",
    );
    await userEvent.click(within(card).getByRole("button", { name: "Replace link" }));
    await waitFor(() =>
      expect(api.slots.update).toHaveBeenCalledWith("s1", {
        streamUrl: "https://www.youtube.com/live/abcDEF12345",
      }),
    );
    await userEvent.click(within(card).getByRole("button", { name: "Remove link" }));
    await waitFor(() =>
      expect(api.slots.update).toHaveBeenLastCalledWith("s1", { streamUrl: null }),
    );
  });

  it("the link is never shown back, and a bad link is refused locally", async () => {
    const api = setup("manager", "active", [slot({ hasStream: true })]);
    const card = await screen.findByTestId("slot-s1");
    expect(within(card).getByText(/Live stream link set/)).toBeInTheDocument();
    await userEvent.click(
      within(card).getByRole("button", { name: "Stream and recording links" }),
    );
    await userEvent.type(within(card).getByLabelText("Live stream link"), "ftp://nope");
    await userEvent.click(within(card).getByRole("button", { name: "Replace link" }));
    expect(await within(card).findByText("Paste a full https link.")).toBeInTheDocument();
    expect(api.slots.update).not.toHaveBeenCalled();
  });

  it("the API's STREAM_URL_REJECTED is explained", async () => {
    const api = setup();
    api.slots.update.mockRejectedValue(
      new IdentityApiError({ status: 422, code: "STREAM_URL_REJECTED", message: "x" }),
    );
    const card = await screen.findByTestId("slot-s1");
    await userEvent.click(
      within(card).getByRole("button", { name: "Stream and recording links" }),
    );
    await userEvent.type(
      within(card).getByLabelText("Live stream link"),
      "https://example.com/x",
    );
    await userEvent.click(within(card).getAllByRole("button", { name: "Save link" })[0]!);
    expect(await within(card).findByRole("alert")).toBeInTheDocument();
  });

  it("a slot with bookings is cancelled only by request, with the refund explained", async () => {
    const api = setup();
    const card = await screen.findByTestId("slot-s1");
    expect(within(card).getByText(/every booking is refunded/)).toBeInTheDocument();
    await userEvent.click(within(card).getByRole("button", { name: "Ask to cancel" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(
      within(dialog).getByLabelText(/Why do you want this/),
      "Priest unwell",
    );
    api.requests.create.mockResolvedValue({ id: "r1" });
    await userEvent.click(within(dialog).getByRole("button", { name: "Send request" }));
    await waitFor(() =>
      expect(api.requests.create).toHaveBeenCalledWith(
        expect.objectContaining({ kind: "slot_cancel", targetId: "s1", payload: {} }),
      ),
    );
  });

  it("an empty slot has no cancel request: closing is the direct way", async () => {
    setup("manager", "active", [slot({ booked: 0 })]);
    const card = await screen.findByTestId("slot-s1");
    expect(
      within(card).queryByRole("button", { name: "Ask to cancel" }),
    ).not.toBeInTheDocument();
    expect(within(card).getByRole("button", { name: "Close slot" })).toBeInTheDocument();
  });

  it("adds a slot for a puja, checking times in IST and the puja's seats", async () => {
    const api = setup();
    await screen.findByTestId("slot-s1");
    await userEvent.click(screen.getByRole("button", { name: "Add a slot" }));
    const panel = screen.getByTestId("add-slot");
    await userEvent.selectOptions(within(panel).getByLabelText(/^Puja/), "p1");
    const form = await within(panel).findByTestId("slot-create-form");
    const next = new Date(Date.now() + 5 * 86_400_000 + 330 * 60_000);
    const day = next.toISOString().slice(0, 10);
    await userEvent.type(within(form).getByLabelText(/Starts/), `${day}T06:30`);
    await userEvent.type(within(form).getByLabelText(/Ends/), `${day}T07:30`);
    const seats = within(form).getByLabelText(/Seats/);
    await userEvent.clear(seats);
    await userEvent.type(seats, "60");
    await userEvent.click(within(form).getByRole("button", { name: "Add slot" }));
    expect(await within(form).findByText(/at most 50 seats/)).toBeInTheDocument();
    expect(api.pujas.createSlot).not.toHaveBeenCalled();
    await userEvent.clear(seats);
    await userEvent.type(seats, "25");
    await userEvent.click(within(form).getByRole("button", { name: "Add slot" }));
    await waitFor(() =>
      expect(api.pujas.createSlot).toHaveBeenCalledWith("p1", {
        startsAt: new Date(`${day}T06:30:00+05:30`).toISOString(),
        endsAt: new Date(`${day}T07:30:00+05:30`).toISOString(),
        capacity: 25,
      }),
    );
    expect(await screen.findByText("The slot was added.")).toBeInTheDocument();
  });

  it("an overlap from the API is shown in words", async () => {
    const api = setup();
    api.pujas.createSlot.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "SLOT_OVERLAP", message: "x" }),
    );
    await screen.findByTestId("slot-s1");
    await userEvent.click(screen.getByRole("button", { name: "Add a slot" }));
    await userEvent.selectOptions(
      within(screen.getByTestId("add-slot")).getByLabelText(/^Puja/),
      "p1",
    );
    const form = await screen.findByTestId("slot-create-form");
    const day = new Date(Date.now() + 6 * 86_400_000).toISOString().slice(0, 10);
    await userEvent.type(within(form).getByLabelText(/Starts/), `${day}T06:30`);
    await userEvent.type(within(form).getByLabelText(/Ends/), `${day}T07:30`);
    await userEvent.click(within(form).getByRole("button", { name: "Add slot" }));
    expect(await within(form).findByRole("alert")).toHaveTextContent(
      "overlaps another open slot",
    );
  });
});

describe("RosterView", () => {
  const roster = {
    slot: slot(),
    attendees: [
      {
        reference: "TB-AAAA11",
        devoteeName: "Ram",
        sankalpNames: "Sita, Lakshman",
        viewingMode: "live",
        status: "confirmed",
      },
    ],
  };

  it("lists names and sankalp names only, with the export for a manager", async () => {
    const api = makeApi({
      slots: {
        list: vi.fn(),
        update: vi.fn(),
        roster: vi.fn().mockResolvedValue(roster),
      },
    });
    renderPortal(<RosterView id="s1" />, { api });
    const table = await screen.findByRole("table");
    expect(within(table).getByText("Ram")).toBeInTheDocument();
    expect(within(table).getByText("Sita, Lakshman")).toBeInTheDocument();
    expect(within(table).queryByText(/@|\+91/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Download CSV" }));
    await waitFor(() =>
      expect(api.exportCsv).toHaveBeenCalledWith("/temple/export/roster/s1"),
    );
  });

  it("hides the export from a viewer and says so", async () => {
    const api = makeApi({
      slots: {
        list: vi.fn(),
        update: vi.fn(),
        roster: vi.fn().mockResolvedValue(roster),
      },
    });
    renderPortal(<RosterView id="s1" />, { api, role: "viewer" });
    await screen.findByRole("table");
    expect(
      screen.queryByRole("button", { name: "Download CSV" }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("no-export-note")).toBeInTheDocument();
  });
});

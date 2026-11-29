import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { makeApi, renderPortal } from "@/test/temple-portal";
import { BookingsView } from "./bookings-view";
import { ChadawaDetailView, ChadawaView } from "./chadawa-view";
import { SettlementsView } from "./settlements-view";

const row = (over = {}) => ({
  id: "c1",
  reference: "TC-AB12CD",
  createdAt: "2026-11-20T05:00:00.000Z",
  paidAt: "2026-11-20T05:01:00.000Z",
  offeringName: "Flowers",
  offeringPaise: 50_100,
  devoteeName: "Ram Kumar",
  sankalpNames: "Sita, Lakshman",
  status: "paid",
  transferStatus: "processed",
  refundedPaise: 0,
  receiptNumber: "RC-0001",
  ...over,
});

describe("ChadawaView", () => {
  function setup(role: "manager" | "viewer" = "manager", items = [row()]) {
    const api = makeApi({
      chadawa: {
        list: vi.fn().mockResolvedValue({ items, nextCursor: null }),
        get: vi.fn().mockResolvedValue(items[0]),
        receipt: vi.fn().mockResolvedValue(new Blob(["pdf"])),
      },
    });
    renderPortal(<ChadawaView />, { api, role });
    return api;
  }

  it("shows the devotee name and sankalp names, never contact or payment details", async () => {
    setup();
    const card = await screen.findByTestId("chadawa-c1");
    expect(card).toHaveTextContent("TC-AB12CD");
    expect(card).toHaveTextContent("Flowers · ₹501");
    expect(card).toHaveTextContent("Ram Kumar");
    expect(card).toHaveTextContent("Sita, Lakshman");
    expect(card).toHaveTextContent("Paid");
    expect(card).toHaveTextContent("Transferred");
    expect(card.textContent).not.toMatch(/@|\+91|order_|pay_|upi/i);
  });

  it("filters go to the API: status, transfer, range and the search text", async () => {
    const api = setup();
    await screen.findByTestId("chadawa-c1");
    await userEvent.selectOptions(screen.getByLabelText("Payment"), "refunded");
    await userEvent.selectOptions(
      screen.getByLabelText("Transfer to the temple"),
      "failed",
    );
    await userEvent.type(screen.getByLabelText("Search"), "Ram");
    await userEvent.click(screen.getByRole("button", { name: "Search" }));
    await waitFor(() => {
      const last = api.chadawa.list.mock.calls.at(-1)![0];
      expect(last).toMatchObject({
        status: "refunded",
        transferStatus: "failed",
        q: "Ram",
      });
      expect(last.from).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
  });

  it("a manager exports the CSV for the chosen range with the contract's file name", async () => {
    const api = setup();
    await screen.findByTestId("chadawa-c1");
    const urlSpy = vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => {});
    await userEvent.click(screen.getAllByRole("button", { name: "Download CSV" })[0]!);
    await waitFor(() => expect(api.exportCsv).toHaveBeenCalled());
    const path = api.exportCsv.mock.calls[0]![0] as string;
    expect(path).toMatch(
      /^\/temple\/export\/chadawa\?from=\d{4}-\d{2}-\d{2}&to=\d{4}-\d{2}-\d{2}$/,
    );
    await waitFor(() => expect(click).toHaveBeenCalled());
    expect(urlSpy).toHaveBeenCalled();
    const link = click.mock.instances[0] as unknown as HTMLAnchorElement;
    expect(link.download).toMatch(
      /^tredeva-kashi-temple-chadawa-\d{4}-\d{2}-\d{2}_\d{4}-\d{2}-\d{2}\.csv$/,
    );
  });

  it("downloads are hidden from a viewer (export and receipt)", async () => {
    setup("viewer");
    await screen.findByTestId("chadawa-c1");
    expect(
      screen.queryByRole("button", { name: "Download CSV" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Download receipt" }),
    ).not.toBeInTheDocument();
  });

  it("a manager downloads the receipt of a paid offering, none for an unpaid one", async () => {
    const api = setup("manager", [
      row(),
      row({ id: "c2", status: "created", receiptNumber: null }),
    ]);
    await screen.findByTestId("chadawa-c2");
    vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:x");
    vi.spyOn(URL, "revokeObjectURL").mockImplementation(() => {});
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
    expect(
      within(screen.getByTestId("chadawa-c2")).queryByRole("button", {
        name: "Download receipt",
      }),
    ).not.toBeInTheDocument();
    await userEvent.click(
      within(screen.getByTestId("chadawa-c1")).getByRole("button", {
        name: "Download receipt",
      }),
    );
    await waitFor(() => expect(api.chadawa.receipt).toHaveBeenCalledWith("c1"));
  });

  it("an empty result says so", async () => {
    setup("manager", []);
    expect(
      await screen.findByText("No offerings match these filters."),
    ).toBeInTheDocument();
  });

  it("the detail page shows the same row and the privacy note", async () => {
    const api = makeApi({
      chadawa: { list: vi.fn(), get: vi.fn().mockResolvedValue(row()), receipt: vi.fn() },
    });
    renderPortal(<ChadawaDetailView id="c1" />, { api });
    expect(await screen.findByTestId("chadawa-c1")).toBeInTheDocument();
    expect(screen.getByText("Receipt number: RC-0001")).toBeInTheDocument();
    expect(screen.getByText(/never shown here/)).toBeInTheDocument();
  });
});

describe("BookingsView", () => {
  const booking = {
    id: "b1",
    reference: "TB-ZZ99YY",
    createdAt: "2026-11-20T05:00:00.000Z",
    pujaName: "Rudrabhishek",
    slotStartsAt: "2026-12-01T01:00:00.000Z",
    viewingMode: "live",
    devoteeName: "Ram Kumar",
    sankalpNames: "Sita",
    pricePaise: 150_000,
    commissionPaise: 15_000,
    netPaise: 135_000,
    status: "confirmed",
    transferStatus: "pending",
  };
  it("shows price, commission and net for the temple, and hides exports from a viewer", async () => {
    const api = makeApi({
      bookings: {
        list: vi.fn().mockResolvedValue({ items: [booking], nextCursor: null }),
      },
    });
    const { unmount } = renderPortal(<BookingsView />, { api });
    const card = await screen.findByTestId("booking-b1");
    expect(card).toHaveTextContent("₹1,500");
    expect(card).toHaveTextContent("₹150");
    expect(card).toHaveTextContent("₹1,350");
    expect(card).toHaveTextContent("Live online");
    expect(screen.getByRole("button", { name: "Download CSV" })).toBeInTheDocument();
    unmount();
    renderPortal(<BookingsView />, { api, role: "viewer" });
    await screen.findByTestId("booking-b1");
    expect(
      screen.queryByRole("button", { name: "Download CSV" }),
    ).not.toBeInTheDocument();
  });
  it("loads more pages with the cursor", async () => {
    const list = vi
      .fn()
      .mockResolvedValueOnce({ items: [booking], nextCursor: "c2" })
      .mockResolvedValueOnce({ items: [{ ...booking, id: "b2" }], nextCursor: null });
    renderPortal(<BookingsView />, { api: makeApi({ bookings: { list } }) });
    await screen.findByTestId("booking-b1");
    await userEvent.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByTestId("booking-b2")).toBeInTheDocument();
    expect(list.mock.calls[1]![0]).toMatchObject({ cursor: "c2" });
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });
});

describe("SettlementsView", () => {
  const data = {
    totals: {
      grossPaise: 1_000_000,
      commissionPaise: 100_000,
      netPaise: 900_000,
      processedPaise: 700_000,
      pendingPaise: 150_000,
      failedPaise: 50_000,
    },
    lines: [
      {
        kind: "temple_puja",
        reference: "TB-AAA111",
        at: "2026-11-20T05:00:00.000Z",
        grossPaise: 150_000,
        commissionPaise: 15_000,
        netPaise: 135_000,
        transferStatus: "processed",
      },
      {
        kind: "chadawa",
        reference: "TC-BBB222",
        at: "2026-11-21T05:00:00.000Z",
        grossPaise: 50_000,
        commissionPaise: 0,
        netPaise: 50_000,
        transferStatus: "failed",
      },
    ],
  };
  it("shows the totals, the commission term and the lines in a table", async () => {
    const api = makeApi({ settlements: { get: vi.fn().mockResolvedValue(data) } });
    renderPortal(<SettlementsView />, { api });
    expect(await screen.findByTestId("stat-processed")).toHaveTextContent("₹7,000");
    expect(screen.getByTestId("stat-pending")).toHaveTextContent("₹1,500");
    expect(screen.getByTestId("stat-failed")).toHaveTextContent("₹500");
    expect(
      screen.getByText(/commission on temple puja bookings is 10%/),
    ).toBeInTheDocument();
    const table = screen.getByRole("table");
    expect(within(table).getByText("TB-AAA111")).toBeInTheDocument();
    expect(within(table).getByText("Transfer failed")).toBeInTheDocument();
    expect(table.textContent).not.toMatch(/convenience|fee/i);
  });
  it("the export is for managers", async () => {
    const api = makeApi({ settlements: { get: vi.fn().mockResolvedValue(data) } });
    const { unmount } = renderPortal(<SettlementsView />, { api });
    expect(
      await screen.findByRole("button", { name: "Download CSV" }),
    ).toBeInTheDocument();
    unmount();
    renderPortal(<SettlementsView />, { api, role: "viewer" });
    await screen.findByRole("table");
    expect(
      screen.queryByRole("button", { name: "Download CSV" }),
    ).not.toBeInTheDocument();
  });
});

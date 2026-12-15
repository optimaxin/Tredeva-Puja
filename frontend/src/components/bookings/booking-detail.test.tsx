import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { BookingsApi } from "@/lib/api/bookings";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";
import { BookingDetailView } from "./booking-detail";
import { cancelPreview, detail, refundPreview } from "./test-utils";

vi.mock("@/lib/bookings/download", () => ({ saveBlob: vi.fn() }));
import { saveBlob } from "@/lib/bookings/download";

type MockedApi = BookingsApi & { [K in keyof BookingsApi]: Mock };

function makeApi(first = detail()): MockedApi {
  return {
    get: vi.fn().mockResolvedValue(first),
    cancelPreview: vi.fn().mockResolvedValue(cancelPreview()),
    cancel: vi.fn(),
    invoice: vi.fn().mockResolvedValue(new Blob(["x"])),
  } as unknown as MockedApi;
}

describe("BookingDetailView", () => {
  it("shows status, schedule, address, devotee details and the price breakdown", async () => {
    renderWithIntl(<BookingDetailView id="b1" api={makeApi()} />);
    expect(
      await screen.findByRole("heading", { name: "Ganesh Puja" }),
    ).toBeInTheDocument();
    expect(screen.getAllByText("Confirmed").length).toBeGreaterThan(0);
    expect(
      screen.getByText(/12 Temple Road, Varanasi, Uttar Pradesh 221001/),
    ).toBeInTheDocument();
    expect(screen.getByText("Asha Rao")).toBeInTheDocument();
    expect(screen.getByTestId("quote-total")).toHaveTextContent("₹2,499");
    expect(screen.getByText("Paid")).toBeInTheDocument();
  });

  it("renders the status timeline from events, latest marked current", async () => {
    renderWithIntl(<BookingDetailView id="b1" api={makeApi()} />);
    const timeline = await screen.findByRole("list", { name: "Progress" });
    const items = within(timeline).getAllByRole("listitem");
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent("Created");
    expect(items[1]).toHaveTextContent("Confirmed");
    expect(items[1]).toHaveAttribute("aria-current", "step");
  });

  it("shows only the pandit's first name once assigned, and a placeholder before", async () => {
    const { unmount } = renderWithIntl(<BookingDetailView id="b1" api={makeApi()} />);
    expect(await screen.findByText("A pandit will be assigned soon")).toBeInTheDocument();
    unmount();
    renderWithIntl(
      <BookingDetailView
        id="b1"
        api={makeApi(
          detail({ status: "pandit_assigned", pandit: { firstName: "Ramesh" } }),
        )}
      />,
    );
    expect(await screen.findByText("Pandit Ramesh")).toBeInTheDocument();
  });

  it("lists refunds with their status", async () => {
    renderWithIntl(
      <BookingDetailView
        id="b1"
        api={makeApi(
          detail({
            status: "cancelled",
            canCancel: false,
            refunds: [
              {
                id: "r1",
                amountPaise: 100000,
                status: "processed",
                createdAt: "2026-11-26T05:00:00.000Z",
              },
            ],
          }),
        )}
      />,
    );
    expect(await screen.findByTestId("refund-list")).toHaveTextContent(
      "₹1,000 · Refunded",
    );
  });

  it("offers the invoice download only when it is available, and downloads it", async () => {
    const user = userEvent.setup();
    const none = makeApi(detail({ invoiceAvailable: false, canCancel: false }));
    const { unmount } = renderWithIntl(<BookingDetailView id="b1" api={none} />);
    await screen.findByRole("heading", { name: "Ganesh Puja" });
    expect(screen.queryByRole("button", { name: /invoice/i })).toBeNull();
    unmount();

    const api = makeApi(detail({ invoiceAvailable: true }));
    renderWithIntl(<BookingDetailView id="b1" api={api} />);
    await user.click(await screen.findByRole("button", { name: "Download invoice" }));
    await waitFor(() =>
      expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), "invoice-TP-7K3Q9X.pdf"),
    );
    // No invoiceUrl (older server): falls back to the documented path.
    expect(api.invoice).toHaveBeenCalledWith("/bookings/b1/invoice");
  });

  it("downloads the invoice from invoiceUrl through the authenticated blob helper, not a link", async () => {
    const user = userEvent.setup();
    const api = makeApi(
      detail({ invoiceAvailable: true, invoiceUrl: "/bookings/b1/invoice" }),
    );
    renderWithIntl(<BookingDetailView id="b1" api={api} />);
    await screen.findByRole("button", { name: "Download invoice" });
    expect(screen.queryByRole("link", { name: /invoice/i })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Download invoice" }));
    await waitFor(() => expect(api.invoice).toHaveBeenCalledWith("/bookings/b1/invoice"));
    expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), "invoice-TP-7K3Q9X.pdf");
  });

  it("shows INVOICE_NOT_AVAILABLE as copy when the download fails", async () => {
    const user = userEvent.setup();
    const api = makeApi(
      detail({ invoiceAvailable: true, invoiceUrl: "/bookings/b1/invoice" }),
    );
    api.invoice.mockRejectedValue(
      new IdentityApiError({ status: 404, code: "INVOICE_NOT_AVAILABLE", message: "x" }),
    );
    renderWithIntl(<BookingDetailView id="b1" api={api} />);
    await user.click(await screen.findByRole("button", { name: "Download invoice" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The invoice is not ready yet.",
    );
  });

  it("labels every refund status in English and Hindi", async () => {
    const statuses = [
      "requested",
      "pending_approval",
      "approved",
      "processing",
      "processed",
      "failed",
      "rejected",
    ];
    const refunds = statuses.map((status, i) => ({
      id: `r${i}`,
      amountPaise: 1000 * (i + 1),
      status,
      createdAt: "2026-11-26T05:00:00.000Z",
    }));
    const en = renderWithIntl(
      <BookingDetailView id="b1" api={makeApi(detail({ refunds, canCancel: false }))} />,
    );
    const list = await screen.findByTestId("refund-list");
    for (const label of [
      "Requested",
      "Waiting for approval",
      "Approved",
      "Processing",
      "Refunded",
      "Failed",
      "Rejected",
    ]) {
      expect(list).toHaveTextContent(`· ${label}`);
    }
    en.unmount();
    renderWithIntl(
      <BookingDetailView id="b1" api={makeApi(detail({ refunds, canCancel: false }))} />,
      { locale: "hi" },
    );
    const hi = await screen.findByTestId("refund-list");
    expect(hi).toHaveTextContent("· अस्वीकृत");
    expect(hi).toHaveTextContent("· मंज़ूरी का इंतज़ार");
  });

  it("shows the refund_rejected and refund_completed events on the timeline", async () => {
    renderWithIntl(
      <BookingDetailView
        id="b1"
        api={makeApi(
          detail({
            status: "refunded",
            canCancel: false,
            events: [
              ...detail().events,
              {
                event: "refund_rejected",
                fromStatus: "confirmed",
                toStatus: "confirmed",
                at: "2026-11-26T05:00:00.000Z",
                reason: "Not eligible",
              },
              {
                event: "refund_completed",
                fromStatus: "cancelled",
                toStatus: "refunded",
                at: "2026-11-27T05:00:00.000Z",
                reason: null,
              },
            ],
          }),
        )}
      />,
    );
    const timeline = await screen.findByRole("list", { name: "Progress" });
    expect(timeline).toHaveTextContent("Refund request rejected");
    expect(timeline).toHaveTextContent("Not eligible");
    expect(timeline).toHaveTextContent("Refund completed");
  });

  it("hides the cancel button when the booking cannot be cancelled", async () => {
    renderWithIntl(
      <BookingDetailView id="b1" api={makeApi(detail({ canCancel: false }))} />,
    );
    await screen.findByRole("heading", { name: "Ganesh Puja" });
    expect(screen.queryByRole("button", { name: "Cancel booking" })).toBeNull();
  });

  it("cancel opens the confirm dialog with the refund preview, and updates the page after confirming", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    const cancelled = detail({ status: "cancelled", canCancel: false });
    api.cancel.mockResolvedValue({ booking: cancelled, refundPreview: refundPreview() });
    renderWithIntl(<BookingDetailView id="b1" api={api} />);
    await user.click(await screen.findByRole("button", { name: "Cancel booking" }));
    expect(await screen.findByTestId("refund-preview")).toHaveTextContent(
      "You will get back ₹2,499",
    );
    await user.type(screen.getByLabelText(/Why are you cancelling/), "Plans changed");
    await user.click(
      within(screen.getByRole("dialog")).getByRole("button", { name: "Cancel booking" }),
    );
    await waitFor(() =>
      expect(screen.getAllByText("Cancelled").length).toBeGreaterThan(0),
    );
    expect(api.cancel).toHaveBeenCalledWith("b1", "Plans changed");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows an error with retry when the booking cannot be loaded", async () => {
    const api = makeApi();
    api.get.mockRejectedValueOnce(new Error("boom"));
    const user = userEvent.setup();
    renderWithIntl(<BookingDetailView id="b1" api={api} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "couldn’t load this booking",
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByRole("heading", { name: "Ganesh Puja" }),
    ).toBeInTheDocument();
  });
});

describe("BookingDetailView: live status polling", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const tick = (ms: number) =>
    act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

  it("re-reads every 10 s while the booking can still change, and picks up the new status", async () => {
    const api = makeApi(detail({ status: "confirmed" }));
    renderWithIntl(<BookingDetailView id="b1" api={api} />);
    await screen.findByRole("heading", { name: "Ganesh Puja" });
    expect(api.get).toHaveBeenCalledTimes(1);
    api.get.mockResolvedValue(
      detail({ status: "pandit_assigned", pandit: { firstName: "Ramesh" } }),
    );
    await tick(10_000);
    expect(api.get).toHaveBeenCalledTimes(2);
    expect(await screen.findByText("Pandit Ramesh")).toBeInTheDocument();
    expect(screen.getAllByText("Pandit assigned").length).toBeGreaterThan(0);
  });

  it("stops polling once the booking is terminal", async () => {
    const api = makeApi(detail({ status: "cancelled", canCancel: false }));
    renderWithIntl(<BookingDetailView id="b1" api={api} />);
    await screen.findByRole("heading", { name: "Ganesh Puja" });
    await tick(60_000);
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("live-note")).toBeNull();
  });

  it("does not poll while the tab is hidden", async () => {
    const api = makeApi(detail({ status: "confirmed" }));
    renderWithIntl(<BookingDetailView id="b1" api={api} />);
    await screen.findByRole("heading", { name: "Ganesh Puja" });
    const visibility = vi
      .spyOn(document, "visibilityState", "get")
      .mockReturnValue("hidden");
    await tick(30_000);
    expect(api.get).toHaveBeenCalledTimes(1);
    visibility.mockReturnValue("visible");
    await tick(10_000);
    expect(api.get).toHaveBeenCalledTimes(2);
    visibility.mockRestore();
  });

  it("keeps the last good data and says it is stale when a refresh fails", async () => {
    const api = makeApi(detail({ status: "confirmed" }));
    renderWithIntl(<BookingDetailView id="b1" api={api} />);
    await screen.findByRole("heading", { name: "Ganesh Puja" });
    api.get.mockRejectedValue(new Error("offline"));
    await tick(10_000);
    expect(await screen.findByTestId("live-note")).toHaveTextContent("couldn’t refresh");
    expect(screen.getByRole("heading", { name: "Ganesh Puja" })).toBeInTheDocument();
  });

  describe("refund banner", () => {
    const refund = (status: string) => ({
      id: "r1",
      amountPaise: 249900,
      status,
      createdAt: "2026-11-26T05:00:00.000Z",
    });
    const unconfirmedEvents = [
      {
        event: "created",
        fromStatus: null,
        toStatus: "created",
        at: "2026-11-25T05:00:00.000Z",
        reason: null,
      },
      {
        event: "payment_pending",
        fromStatus: "created",
        toStatus: "payment_pending",
        at: "2026-11-25T05:01:00.000Z",
        reason: null,
      },
    ];

    it.each(["payment_pending", "cancelled", "failed"] as const)(
      "a never-confirmed %s booking with an open refund explains the refund and offers the puja",
      async (status) => {
        renderWithIntl(
          <BookingDetailView
            id="b1"
            api={makeApi(
              detail({
                status,
                canCancel: false,
                payment: { status: "captured", method: null, capturedAt: null },
                events: unconfirmedEvents,
                refunds: [refund("processing")],
              }),
            )}
          />,
        );
        const banner = await screen.findByTestId("refund-notice");
        expect(banner).toHaveTextContent(
          "Your payment could not confirm this booking. A full refund has been started and will reach your account in 5-7 working days. You can book again.",
        );
        expect(
          within(banner).getByRole("link", { name: "Back to the puja" }),
        ).toHaveAttribute("href", "/pujas/ganesh-puja");
        expect(screen.queryByText(/has not been completed/)).toBeNull();
      },
    );

    it("a cancelled booking that was confirmed gets the plain refund message", async () => {
      renderWithIntl(
        <BookingDetailView
          id="b1"
          api={makeApi(
            detail({
              status: "cancelled",
              canCancel: false,
              refunds: [refund("requested")],
            }),
          )}
        />,
      );
      const banner = await screen.findByTestId("refund-notice");
      expect(banner).toHaveTextContent("Your refund has been started");
      expect(banner).not.toHaveTextContent("could not confirm");
    });

    it("shows no banner once the refund is processed, or for a live booking", async () => {
      const { unmount } = renderWithIntl(
        <BookingDetailView
          id="b1"
          api={makeApi(
            detail({
              status: "cancelled",
              canCancel: false,
              refunds: [refund("processed")],
            }),
          )}
        />,
      );
      await screen.findByTestId("refund-list");
      expect(screen.queryByTestId("refund-notice")).toBeNull();
      unmount();
      renderWithIntl(
        <BookingDetailView
          id="b1"
          api={makeApi(detail({ refunds: [refund("processing")] }))}
        />,
      );
      await screen.findByTestId("refund-list");
      expect(screen.queryByTestId("refund-notice")).toBeNull();
    });
  });
});

describe("BookingDetailView: Phase 6 live additions", () => {
  const conversation = () => ({
    messages: vi
      .fn()
      .mockResolvedValue({ items: [], nextCursor: null, open: true, closesAt: null }),
    send: vi.fn(),
    callToken: vi.fn(),
  });
  const assigned = (over = {}) =>
    detail({
      status: "pandit_assigned",
      pandit: { firstName: "Ramesh" },
      canCancel: true,
      ...over,
    });
  const show = (booking = assigned()) =>
    renderWithIntl(
      <BookingDetailView
        id="b1"
        api={makeApi(booking)}
        conversationApi={conversation()}
      />,
    );

  it("shows the door OTP card with the code in the pre-start states", async () => {
    show(assigned({ doorOtp: "4821" }));
    expect(await screen.findByTestId("door-otp")).toHaveTextContent("4821");
  });

  it("never shows the door OTP card once the puja has started, or without a code", async () => {
    const { unmount } = show(assigned({ status: "in_progress", doorOtp: "4821" }));
    await screen.findByText("Pandit Ramesh");
    expect(screen.queryByTestId("door-otp")).toBeNull();
    unmount();
    show(assigned({ doorOtp: null }));
    await screen.findByText("Pandit Ramesh");
    expect(screen.queryByTestId("door-otp")).toBeNull();
  });

  it("shows live tracking while the pandit is on the way", async () => {
    show(
      assigned({
        status: "pandit_en_route",
        tracking: { enabled: true, lastPoint: null, etaMinutes: 14 },
      }),
    );
    expect(await screen.findByTestId("tracking-panel")).toHaveTextContent(
      "About 14 minutes away",
    );
  });

  it("shows no tracking panel before the pandit leaves", async () => {
    show(assigned({ tracking: { enabled: false, lastPoint: null, etaMinutes: null } }));
    await screen.findByText("Pandit Ramesh");
    expect(screen.queryByTestId("tracking-panel")).toBeNull();
  });

  it("shows the chat while it is open and the call button only when a call is available", async () => {
    show(assigned({ chatOpen: true, callAvailable: true }));
    expect(await screen.findByTestId("chat-panel")).toHaveTextContent("Chat with Ramesh");
    expect(screen.getByTestId("call-panel")).toBeInTheDocument();
  });

  it("hides chat and call before a pandit is assigned", async () => {
    show(detail({ chatOpen: false, callAvailable: false }));
    await screen.findByRole("heading", { name: "Ganesh Puja" });
    expect(screen.queryByTestId("chat-panel")).toBeNull();
    expect(screen.queryByTestId("call-panel")).toBeNull();
  });

  it("keeps a closed chat readable after a completed puja", async () => {
    const conv = conversation();
    conv.messages.mockResolvedValue({
      items: [],
      nextCursor: null,
      open: false,
      closesAt: "2026-12-01T08:00:00.000Z",
    });
    renderWithIntl(
      <BookingDetailView
        id="b1"
        api={makeApi(assigned({ status: "completed", chatOpen: false }))}
        conversationApi={conv}
      />,
    );
    expect(await screen.findByTestId("chat-closed")).toBeInTheDocument();
  });
});

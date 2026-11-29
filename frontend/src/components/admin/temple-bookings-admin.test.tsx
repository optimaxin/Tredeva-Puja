import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError, type IdentityErrorCode } from "@/lib/api/identity";
import type { AdminTempleBooking } from "@/lib/temples/types";
import { renderWithIntl } from "@/test/intl";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));

const session = { permissions: ["temples.manage"] as string[] };
vi.mock("@/lib/session", () => ({
  useSession: () => ({ roles: ["staff"], permissions: session.permissions }),
}));

import { RequireAccess } from "./require-access";
import { TempleBookingsAdmin } from "./temple-bookings-admin";

const booking = (over: Partial<AdminTempleBooking> = {}): AdminTempleBooking => ({
  id: "b1",
  reference: "TB-ABC123",
  status: "confirmed",
  viewingMode: "live",
  temple: {
    id: "t1",
    slug: "kashi",
    name: "Kashi Temple",
    nameHi: null,
    city: "Varanasi",
  },
  puja: { id: "p1", name: "Rudrabhishek", nameHi: null },
  // 06:30 IST
  slot: {
    id: "s1",
    startsAt: "2026-12-05T01:00:00.000Z",
    endsAt: "2026-12-05T02:00:00.000Z",
  },
  pricePaise: 150_000,
  sankalpNames: "Asha Rao, Ravi Rao",
  holdExpiresAt: null,
  createdAt: "2026-12-01T04:59:00.000Z",
  userId: "u1",
  templeId: "t1",
  commissionBps: 1000,
  commissionPaise: 15_000,
  provider: "razorpay",
  providerOrderId: "order_1",
  providerPaymentId: "pay_1",
  method: "upi",
  failureCode: null,
  capturedAt: "2026-12-01T05:00:00.000Z",
  cancelReason: null,
  transfer: {
    accountId: "acc_1",
    transferId: "trf_1",
    amountPaise: 135_000,
    status: "processed",
    error: null,
    reversedPaise: 0,
  },
  refund: {
    refundedPaise: 0,
    reason: null,
    providerRefundId: null,
    error: null,
    refundedAt: null,
    refundedBy: null,
  },
  ...over,
});

const held = (over: Partial<AdminTempleBooking> = {}) =>
  booking({
    id: "b2",
    reference: "TB-HELD22",
    status: "held",
    holdExpiresAt: "2026-12-01T05:15:00.000Z",
    capturedAt: null,
    providerPaymentId: null,
    transfer: {
      accountId: null,
      transferId: null,
      amountPaise: 135_000,
      status: "pending",
      error: null,
      reversedPaise: 0,
    },
    ...over,
  });

function setup(
  items: AdminTempleBooking[] = [booking()],
  nextCursor: string | null = null,
) {
  const api = {
    lookup: vi.fn().mockResolvedValue({ items: [{ id: "t1", name: "Kashi Temple" }] }),
    bookings: {
      list: vi
        .fn()
        .mockResolvedValueOnce({ items, nextCursor })
        .mockResolvedValue({ items: [], nextCursor: null }),
      get: vi.fn(),
      cancel: vi.fn().mockResolvedValue(booking({ status: "cancelled" })),
      refund: vi.fn().mockResolvedValue(booking({ status: "refunded" })),
    },
  };
  renderWithIntl(<TempleBookingsAdmin api={api as never} />);
  return api;
}

const apiError = (code: IdentityErrorCode, status = 409) =>
  new IdentityApiError({ status, code, message: "x" });

beforeEach(() => {
  session.permissions = ["temples.manage"];
});

describe("TempleBookingsAdmin", () => {
  it("lists a booking with reference, temple, puja, IST slot, viewing mode, price, status and transfer", async () => {
    setup();
    const card = await screen.findByTestId("temple-booking-b1");
    expect(within(card).getByText("TB-ABC123")).toBeInTheDocument();
    expect(card).toHaveTextContent("Kashi Temple · Rudrabhishek");
    expect(card).toHaveTextContent("6:30 am IST");
    expect(card).toHaveTextContent("Watch live");
    expect(card).toHaveTextContent("₹1,500");
    expect(within(card).getByText("Confirmed")).toBeInTheDocument();
    expect(within(card).getByText("Transferred")).toBeInTheDocument();
  });

  it("shows the temple names and all five statuses in the filters", async () => {
    setup();
    await screen.findByTestId("temple-booking-b1");
    expect(
      await screen.findByRole("option", { name: "Kashi Temple" }),
    ).toBeInTheDocument();
    const status = screen.getByLabelText("Status");
    expect(
      within(status)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual([
      "All statuses",
      "Awaiting payment",
      "Confirmed",
      "Cancelled",
      "Refunded",
      "Expired",
    ]);
  });

  it("filters by temple and status through the API", async () => {
    const user = userEvent.setup();
    const api = setup();
    await screen.findByTestId("temple-booking-b1");
    await screen.findByRole("option", { name: "Kashi Temple" });
    await user.selectOptions(screen.getByLabelText("Temple"), "t1");
    await waitFor(() =>
      expect(api.bookings.list).toHaveBeenLastCalledWith({
        temple: "t1",
        status: undefined,
      }),
    );
    await user.selectOptions(screen.getByLabelText("Status"), "held");
    await waitFor(() =>
      expect(api.bookings.list).toHaveBeenLastCalledWith({
        temple: "t1",
        status: "held",
      }),
    );
    expect(await screen.findByTestId("temple-bookings-empty")).toBeInTheDocument();
  });

  it("loads the next page with the cursor", async () => {
    const user = userEvent.setup();
    const api = setup([booking()], "cur1");
    api.bookings.list.mockResolvedValueOnce({
      items: [booking({ id: "b9", reference: "TB-NEXT99" })],
      nextCursor: null,
    });
    await screen.findByTestId("temple-booking-b1");
    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("TB-NEXT99")).toBeInTheDocument();
    expect(screen.getByText("TB-ABC123")).toBeInTheDocument();
    expect(api.bookings.list).toHaveBeenLastCalledWith({
      temple: undefined,
      status: undefined,
      cursor: "cur1",
    });
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("shows a load error with retry", async () => {
    const user = userEvent.setup();
    const api = setup();
    await screen.findByTestId("temple-booking-b1");
    api.bookings.list.mockRejectedValueOnce(apiError("SERVER_ERROR", 500));
    await user.selectOptions(screen.getByLabelText("Status"), "held");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "We couldn’t load the bookings.",
    );
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("temple-bookings-empty")).toBeInTheDocument();
  });

  it("offers Cancel only on a held booking and Refund only on a confirmed one", async () => {
    setup([
      booking(),
      held(),
      booking({ id: "b3", reference: "TB-CANC33", status: "cancelled" }),
      booking({ id: "b4", reference: "TB-REFU44", status: "refunded" }),
      booking({ id: "b5", reference: "TB-EXPI55", status: "expired" }),
    ]);
    const confirmed = await screen.findByTestId("temple-booking-b1");
    const heldCard = screen.getByTestId("temple-booking-b2");
    expect(within(confirmed).getByRole("button", { name: "Refund" })).toBeInTheDocument();
    expect(
      within(confirmed).queryByRole("button", { name: "Cancel booking" }),
    ).toBeNull();
    expect(
      within(heldCard).getByRole("button", { name: "Cancel booking" }),
    ).toBeInTheDocument();
    expect(within(heldCard).queryByRole("button", { name: "Refund" })).toBeNull();
    expect(heldCard).toHaveTextContent("Seat held until");
    for (const id of ["b3", "b4", "b5"]) {
      const card = screen.getByTestId(`temple-booking-${id}`);
      expect(within(card).queryByRole("button", { name: "Refund" })).toBeNull();
      expect(within(card).queryByRole("button", { name: "Cancel booking" })).toBeNull();
    }
  });

  it("hides the transfer badge for a booking that never took payment", async () => {
    setup([held()]);
    const card = await screen.findByTestId("temple-booking-b2");
    expect(within(card).queryByText("Transfer pending")).toBeNull();
  });

  it("refund needs a reason, states reversal-first and the whole payment, then refunds with a key and reloads", async () => {
    const user = userEvent.setup();
    const api = setup();
    await user.click(await screen.findByRole("button", { name: "Refund" }));
    const confirmBox = screen.getByTestId("confirm-b1");
    expect(confirmBox).toHaveTextContent("The transfer to the temple is reversed first");
    expect(confirmBox).toHaveTextContent("the whole payment of ₹1,500 is refunded");
    const confirm = screen.getByRole("button", { name: "Reverse and refund" });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText(/Reason for the refund/), "   ");
    expect(confirm).toBeDisabled();
    await user.clear(screen.getByLabelText(/Reason for the refund/));
    await user.type(screen.getByLabelText(/Reason for the refund/), "  Temple closed ");
    await user.click(confirm);
    await waitFor(() =>
      expect(api.bookings.refund).toHaveBeenCalledWith(
        "b1",
        "Temple closed",
        expect.any(String),
      ),
    );
    expect(await screen.findByText("TB-ABC123 refunded.")).toBeInTheDocument();
    await waitFor(() => expect(api.bookings.list).toHaveBeenCalledTimes(2));
  });

  it("a failed reversal says nothing was refunded and the next attempt uses a new Idempotency-Key", async () => {
    const user = userEvent.setup();
    const api = setup();
    api.bookings.refund
      .mockRejectedValueOnce(apiError("TRANSFER_REVERSAL_FAILED", 502))
      .mockResolvedValue(booking({ status: "refunded" }));
    await user.click(await screen.findByRole("button", { name: "Refund" }));
    await user.type(screen.getByLabelText(/Reason for the refund/), "Mistake");
    await user.click(screen.getByRole("button", { name: "Reverse and refund" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no refund was issued");
    expect(screen.queryByText("TB-ABC123 refunded.")).toBeNull();
    // The reason stays so the admin can retry.
    expect(screen.getByLabelText(/Reason for the refund/)).toHaveValue("Mistake");
    await user.click(screen.getByRole("button", { name: "Reverse and refund" }));
    await waitFor(() => expect(api.bookings.refund).toHaveBeenCalledTimes(2));
    const first = api.bookings.refund.mock.calls[0]![2] as string;
    const second = api.bookings.refund.mock.calls[1]![2] as string;
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
  });

  it("maps BOOKING_NOT_REFUNDABLE and reloads so the row shows its real state", async () => {
    const user = userEvent.setup();
    const api = setup();
    api.bookings.refund.mockRejectedValue(apiError("BOOKING_NOT_REFUNDABLE"));
    // The reload shows the booking as it really is now.
    api.bookings.list.mockResolvedValue({
      items: [booking({ status: "refunded" })],
      nextCursor: null,
    });
    await user.click(await screen.findByRole("button", { name: "Refund" }));
    await user.type(screen.getByLabelText(/Reason for the refund/), "Mistake");
    await user.click(screen.getByRole("button", { name: "Reverse and refund" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "can’t be refunded in its current state",
    );
    await waitFor(() => expect(api.bookings.list).toHaveBeenCalledTimes(2));
  });

  it("cancels a held booking with a required reason and reloads", async () => {
    const user = userEvent.setup();
    const api = setup([held()]);
    await user.click(await screen.findByRole("button", { name: "Cancel booking" }));
    expect(screen.getByTestId("confirm-b2")).toHaveTextContent("No payment was taken");
    const confirm = screen.getByRole("button", { name: "Cancel this booking" });
    expect(confirm).toBeDisabled();
    await user.type(screen.getByLabelText(/Reason for cancelling/), " Caller asked ");
    await user.click(confirm);
    await waitFor(() =>
      expect(api.bookings.cancel).toHaveBeenCalledWith("b2", "Caller asked"),
    );
    expect(await screen.findByText("TB-HELD22 cancelled.")).toBeInTheDocument();
    await waitFor(() => expect(api.bookings.list).toHaveBeenCalledTimes(2));
  });

  it("maps BOOKING_NOT_CANCELLABLE (a payment arrived meanwhile) and reloads", async () => {
    const user = userEvent.setup();
    const api = setup([held()]);
    api.bookings.cancel.mockRejectedValue(apiError("BOOKING_NOT_CANCELLABLE"));
    api.bookings.list.mockResolvedValue({
      items: [held({ status: "confirmed" })],
      nextCursor: null,
    });
    await user.click(await screen.findByRole("button", { name: "Cancel booking" }));
    await user.type(screen.getByLabelText(/Reason for cancelling/), "Caller asked");
    await user.click(screen.getByRole("button", { name: "Cancel this booking" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Refund a confirmed booking instead",
    );
    await waitFor(() => expect(api.bookings.list).toHaveBeenCalledTimes(2));
    expect(screen.queryByText("TB-HELD22 cancelled.")).toBeNull();
  });

  it("Back leaves the confirm step without calling the API", async () => {
    const user = userEvent.setup();
    const api = setup();
    await user.click(await screen.findByRole("button", { name: "Refund" }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.queryByTestId("confirm-b1")).toBeNull();
    expect(api.bookings.refund).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Refund" })).toBeInTheDocument();
  });

  it("expands the detail with the money trail and the transfer and refund errors", async () => {
    const user = userEvent.setup();
    setup([
      booking({
        status: "confirmed",
        transfer: {
          accountId: "acc_1",
          transferId: "trf_1",
          amountPaise: 135_000,
          status: "failed",
          error: "beneficiary account closed",
          reversedPaise: 0,
        },
        refund: {
          refundedPaise: 0,
          reason: null,
          providerRefundId: null,
          error: "reversal rejected by the provider",
          refundedAt: null,
          refundedBy: null,
        },
      }),
    ]);
    const card = await screen.findByTestId("temple-booking-b1");
    // The summary already flags a problem, the errors sit in the detail.
    expect(within(card).getByText("Needs attention")).toBeInTheDocument();
    expect(screen.queryByTestId("details-b1")).toBeNull();
    const toggle = within(card).getByRole("button", { name: "Show details" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");
    const details = screen.getByTestId("details-b1");
    expect(details).toHaveTextContent("Commission (10%)");
    expect(details).toHaveTextContent("₹150");
    expect(details).toHaveTextContent("₹1,350");
    expect(details).toHaveTextContent("order_1");
    expect(details).toHaveTextContent("Asha Rao, Ravi Rao");
    expect(screen.getByTestId("transfer-error-b1")).toHaveTextContent(
      "Transfer problem: beneficiary account closed",
    );
    expect(screen.getByTestId("refund-error-b1")).toHaveTextContent(
      "Refund not issued: reversal rejected by the provider",
    );
    expect(within(card).getByText("Transfer failed")).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Hide details" }));
    expect(screen.queryByTestId("details-b1")).toBeNull();
  });

  it("says so when no problems are recorded", async () => {
    const user = userEvent.setup();
    setup();
    await user.click(await screen.findByRole("button", { name: "Show details" }));
    expect(screen.getByTestId("details-b1")).toHaveTextContent(
      "No transfer or refund problems recorded.",
    );
    expect(screen.queryByText("Needs attention")).toBeNull();
  });

  it("has no fixed pixel widths in its markup, so a 320px screen cannot overflow", async () => {
    const user = userEvent.setup();
    const { container } = renderWithIntlRow();
    await screen.findByTestId("temple-booking-b1");
    await user.click(screen.getByRole("button", { name: "Show details" }));
    await user.click(screen.getByRole("button", { name: "Refund" }));
    const classes = [...container.querySelectorAll("[class]")]
      .map((el) => el.getAttribute("class") ?? "")
      .join(" ");
    // No w-[320px], min-w-[...px], or fixed-width rem/px utilities; long ids wrap.
    expect(classes).not.toMatch(/(^|\s)(min-|max-)?w-\[\d+(px|rem)\]/);
    expect(classes).not.toMatch(/(^|\s)w-(\d+|screen)(\s|$)/);
    expect(classes).toContain("[overflow-wrap:anywhere]");
    // Rows stack as cards, with buttons in a column on narrow screens.
    expect(screen.getByTestId("temple-booking-b1").className).toContain("flex-col");
  });
});

function renderWithIntlRow() {
  const api = {
    lookup: vi.fn().mockResolvedValue({ items: [] }),
    bookings: {
      list: vi.fn().mockResolvedValue({ items: [booking()], nextCursor: null }),
      cancel: vi.fn(),
      refund: vi.fn(),
    },
  };
  return renderWithIntl(<TempleBookingsAdmin api={api as never} />);
}

describe("permission gating", () => {
  it("shows the screen with temples.manage", async () => {
    const api = {
      lookup: vi.fn().mockResolvedValue({ items: [] }),
      bookings: { list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }) },
    };
    renderWithIntl(
      <RequireAccess permission="temples.manage">
        <TempleBookingsAdmin api={api as never} />
      </RequireAccess>,
    );
    expect(
      await screen.findByRole("heading", { name: "Temple puja bookings" }),
    ).toBeInTheDocument();
  });

  it("shows no-access and never fetches without temples.manage", () => {
    session.permissions = ["chadawa.manage"];
    const api = {
      lookup: vi.fn(),
      bookings: { list: vi.fn() },
    };
    renderWithIntl(
      <RequireAccess permission="temples.manage">
        <TempleBookingsAdmin api={api as never} />
      </RequireAccess>,
    );
    expect(screen.getByTestId("no-access")).toBeInTheDocument();
    expect(api.bookings.list).not.toHaveBeenCalled();
    expect(api.lookup).not.toHaveBeenCalled();
  });
});

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import type {
  TempleBookingView,
  TempleDetail,
  TemplePuja,
  TempleSlot,
} from "@/lib/temples/types";
import { renderWithIntl } from "@/test/intl";
import {
  TempleBookingFlow,
  groupSlotsByDay,
  isSlotBookable,
} from "./temple-booking-flow";

const push = vi.hoisted(() => vi.fn());
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({ push, replace: vi.fn(), back: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => "/",
}));

const temple: TempleDetail = {
  id: "t1",
  slug: "kashi",
  name: "Kashi Temple",
  nameHi: null,
  legalName: "Trust",
  city: "Varanasi",
  state: "Uttar Pradesh",
  images: [],
  latitude: null,
  longitude: null,
  deitySlugs: [],
  description: null,
  descriptionHi: null,
};
const puja: TemplePuja = {
  id: "p1",
  name: "Rudrabhishek",
  nameHi: null,
  description: null,
  descriptionHi: null,
  pricePaise: 150_000,
  viewingModes: ["live", "in_person", "recording"],
  capacity: 50,
};
const slot = (over: Partial<TempleSlot> = {}): TempleSlot => ({
  id: "s1",
  startsAt: "2099-12-01T01:00:00.000Z",
  endsAt: "2099-12-01T02:00:00.000Z",
  capacity: 50,
  seatsLeft: 12,
  status: "open",
  ...over,
});
const held = (over: Partial<TempleBookingView> = {}): TempleBookingView => ({
  id: "tb1",
  reference: "TB-ABC123",
  status: "held",
  viewingMode: "live",
  temple: {
    id: "t1",
    slug: "kashi",
    name: "Kashi Temple",
    nameHi: null,
    city: "Varanasi",
  },
  puja: { id: "p1", name: "Rudrabhishek", nameHi: null },
  slot: {
    id: "s1",
    startsAt: "2099-12-01T01:00:00.000Z",
    endsAt: "2099-12-01T02:00:00.000Z",
  },
  pricePaise: 150_000,
  sankalpNames: null,
  holdExpiresAt: "2099-12-01T00:15:00.000Z",
  streamUrl: null,
  recordingUrl: null,
  createdAt: "2099-11-30T00:00:00.000Z",
  ...over,
});

function setup(over: Record<string, unknown> = {}) {
  const api = {
    get: vi.fn().mockResolvedValue(temple),
    pujas: vi.fn().mockResolvedValue({ items: [puja] }),
    slots: vi.fn().mockResolvedValue({
      items: [
        slot(),
        slot({
          id: "s2",
          startsAt: "2099-12-01T03:00:00.000Z",
          endsAt: "2099-12-01T04:00:00.000Z",
          seatsLeft: 0,
          status: "full",
        }),
      ],
    }),
    book: vi.fn().mockResolvedValue(held()),
    payBooking: vi.fn().mockResolvedValue({
      orderId: "order_1",
      keyId: "rzp_test_abc",
      amountPaise: 150_000,
      currency: "INR",
      reference: "TB-ABC123",
    }),
    verifyBooking: vi
      .fn()
      .mockResolvedValue(held({ status: "confirmed", holdExpiresAt: null })),
    fakeCapture: vi.fn(),
    bookingMine: vi.fn(),
    ...over,
  };
  const checkout = vi.fn().mockResolvedValue({
    kind: "success",
    payment: {
      razorpay_order_id: "order_1",
      razorpay_payment_id: "pay_1",
      razorpay_signature: "sig_1",
    },
  });
  return { api, checkout };
}

beforeEach(() => push.mockClear());

describe("slot helpers", () => {
  it("groups slots by IST day and treats full or closed slots as not bookable", () => {
    const days = groupSlotsByDay([
      slot({ id: "a", startsAt: "2099-12-01T20:00:00.000Z" }), // 01:30 IST on the 2nd
      slot({ id: "b", startsAt: "2099-12-01T03:00:00.000Z" }),
    ]);
    expect([...days.keys()]).toEqual(["2099-12-01", "2099-12-02"]);
    expect(isSlotBookable(slot())).toBe(true);
    expect(isSlotBookable(slot({ seatsLeft: 0 }))).toBe(false);
    expect(isSlotBookable(slot({ status: "closed" }))).toBe(false);
  });
});

describe("TempleBookingFlow", () => {
  async function ready() {
    const user = userEvent.setup();
    const s = setup();
    renderWithIntl(
      <TempleBookingFlow slug="kashi" pujaId="p1" api={s.api} checkout={s.checkout} />,
    );
    await screen.findByTestId("slot-picker");
    return { user, ...s };
  }

  it("shows the slots with seats left, disables a full one, and keeps Pay off until a slot and a mode are chosen", async () => {
    const { user } = await ready();
    const picker = screen.getByTestId("slot-picker");
    const radios = within(picker).getAllByRole("radio");
    expect(radios).toHaveLength(2);
    expect(radios[0]).toBeEnabled();
    expect(radios[1]).toBeDisabled();
    expect(within(picker).getByText("12 seats left")).toBeInTheDocument();
    expect(within(picker).getByText("Full")).toBeInTheDocument();
    const pay = screen.getByRole("button", { name: "Pay ₹1,500" });
    expect(pay).toBeDisabled();
    await user.click(radios[0]!);
    expect(pay).toBeDisabled(); // no mode yet
    await user.click(screen.getByRole("radio", { name: /Watch live/ }));
    expect(pay).toBeEnabled();
  });

  it("books the held seat with the mode and names, pays it, and goes to the booking page", async () => {
    const { user, api, checkout } = await ready();
    await user.click(within(screen.getByTestId("slot-picker")).getAllByRole("radio")[0]!);
    await user.click(screen.getByRole("radio", { name: /Watch live/ }));
    await user.type(screen.getByLabelText("Name 1"), "Asha Rao");
    await user.click(screen.getByRole("button", { name: "Pay ₹1,500" }));
    await waitFor(() =>
      expect(push).toHaveBeenCalledWith("/account/temple-bookings/tb1"),
    );
    expect(api.book).toHaveBeenCalledWith(
      "s1",
      { viewingMode: "live", sankalpNames: ["Asha Rao"] },
      expect.any(String),
    );
    expect(api.payBooking).toHaveBeenCalledWith("tb1", expect.any(String));
    expect(checkout).toHaveBeenCalledWith(
      expect.objectContaining({ amount: 150_000, order_id: "order_1" }),
    );
    expect(api.verifyBooking).toHaveBeenCalledWith({
      bookingId: "tb1",
      razorpayOrderId: "order_1",
      razorpayPaymentId: "pay_1",
      razorpaySignature: "sig_1",
    });
  });

  it("when the slot filled up meanwhile it says so, reloads the slots and clears the choice", async () => {
    const { user, api } = await ready();
    api.book.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "SLOT_FULL", message: "x" }),
    );
    await user.click(within(screen.getByTestId("slot-picker")).getAllByRole("radio")[0]!);
    await user.click(screen.getByRole("radio", { name: /Watch live/ }));
    await user.click(screen.getByRole("button", { name: "Pay ₹1,500" }));
    expect(
      await screen.findByText("That time just filled up. Please pick another."),
    ).toBeInTheDocument();
    await waitFor(() => expect(api.slots).toHaveBeenCalledTimes(2));
    expect(screen.getByRole("button", { name: "Pay ₹1,500" })).toBeDisabled();
    expect(push).not.toHaveBeenCalled();
  });

  it("keeps the held seat when the payment popup is closed and pays the same booking on retry", async () => {
    const { user, api, checkout } = await ready();
    checkout.mockResolvedValueOnce({ kind: "closed", failure: null });
    await user.click(within(screen.getByTestId("slot-picker")).getAllByRole("radio")[0]!);
    await user.click(screen.getByRole("radio", { name: /Watch live/ }));
    await user.click(screen.getByRole("button", { name: "Pay ₹1,500" }));
    expect(await screen.findByText(/payment window was closed/)).toBeInTheDocument();
    expect(screen.getByTestId("hold-countdown")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Pay ₹1,500" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(api.book).toHaveBeenCalledTimes(1);
    expect(api.payBooking).toHaveBeenCalledTimes(2);
  });

  it("when the hold ran out during payment (HOLD_EXPIRED) it releases the booking, reloads and asks to book again", async () => {
    const { user, api } = await ready();
    api.payBooking.mockRejectedValueOnce(
      new IdentityApiError({ status: 409, code: "HOLD_EXPIRED", message: "x" }),
    );
    await user.click(within(screen.getByTestId("slot-picker")).getAllByRole("radio")[0]!);
    await user.click(screen.getByRole("radio", { name: /Watch live/ }));
    await user.click(screen.getByRole("button", { name: "Pay ₹1,500" }));
    expect(
      await screen.findByText(/seat hold ran out while you were paying/),
    ).toBeInTheDocument();
    await waitFor(() => expect(api.slots).toHaveBeenCalledTimes(2));
    expect(screen.queryByTestId("hold-countdown")).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it("explains TOO_MANY_HOLDS when booking is refused", async () => {
    const { user, api } = await ready();
    api.book.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "TOO_MANY_HOLDS", message: "x" }),
    );
    await user.click(within(screen.getByTestId("slot-picker")).getAllByRole("radio")[0]!);
    await user.click(screen.getByRole("radio", { name: /Watch live/ }));
    await user.click(screen.getByRole("button", { name: "Pay ₹1,500" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "several unpaid bookings (at most 5)",
    );
  });

  it("says there are no dates when none are open, and offers no fake ones", async () => {
    const s = setup({ slots: vi.fn().mockResolvedValue({ items: [] }) });
    renderWithIntl(
      <TempleBookingFlow slug="kashi" pujaId="p1" api={s.api} checkout={s.checkout} />,
    );
    expect(await screen.findByTestId("no-slots")).toBeInTheDocument();
    expect(screen.queryByRole("radio", { name: /–/ })).toBeNull();
  });

  it("explains a puja that is not on the temple's list", async () => {
    const s = setup({ pujas: vi.fn().mockResolvedValue({ items: [] }) });
    renderWithIntl(
      <TempleBookingFlow slug="kashi" pujaId="p1" api={s.api} checkout={s.checkout} />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "not available at this temple any more",
    );
  });
});

import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as BookingsModule from "@/lib/api/bookings";
import type * as IdentityModule from "@/lib/api/identity";
import { IdentityApiError } from "@/lib/api/identity";
import type { BookablePuja } from "@/lib/bookings/bookable";
import { renderWithIntl } from "@/test/intl";
import { detail, quote } from "./test-utils";

const api = vi.hoisted(() => ({
  slots: vi.fn(),
  quote: vi.fn(),
  create: vi.fn(),
  pay: vi.fn(),
  verify: vi.fn(),
  fakeCapture: vi.fn(),
  get: vi.fn(),
  refundPolicy: vi.fn(),
}));
const identity = vi.hoisted(() => ({
  listAddresses: vi.fn(),
  listFamilyMembers: vi.fn(),
  getMe: vi.fn(),
  createFamilyMember: vi.fn(),
  createAddress: vi.fn(),
  geocode: vi.fn(),
  lookupPincode: vi.fn(),
}));
const push = vi.hoisted(() => vi.fn());

vi.mock("@/lib/api/bookings", async (importOriginal) => ({
  ...(await importOriginal<typeof BookingsModule>()),
  bookingsApi: api,
}));
vi.mock("@/lib/api/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof IdentityModule>()),
  identityApi: identity,
}));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => ({ push }),
  usePathname: () => "/",
}));
vi.mock("@/components/account/address-map-lazy", () => ({ LazyAddressMap: () => null }));

import { BookingFlow } from "./booking-flow";

const PLACEHOLDER_POLICY = {
  freeCancelHoursBefore: 24,
  beforeAssignmentBps: 10000,
  afterAssignmentBps: 5000,
  afterDispatchBps: 2500,
  afterStartBps: 0,
  isPlaceholder: true,
};
const SLOT = "2026-12-01T03:30:00.000Z";
const online: BookablePuja = {
  id: "p1",
  slug: "ganesh-puja",
  nameEn: "Ganesh Puja",
  nameHi: "गणेश पूजा",
  modes: [{ mode: "online", durationMinutes: 60, basePricePaise: 200000 }],
};
const both: BookablePuja = {
  ...online,
  modes: [
    { mode: "offline", durationMinutes: 90, basePricePaise: 250000 },
    { mode: "online", durationMinutes: 60, basePricePaise: 200000 },
  ],
};

const label = () => screen.getByTestId("step-label").textContent;

beforeEach(() => {
  vi.clearAllMocks();
  api.slots.mockResolvedValue({
    date: "2026-12-01",
    slots: [
      {
        startsAt: "2026-12-01T03:00:00.000Z",
        endsAt: "2026-12-01T04:30:00.000Z",
        available: false,
      },
      { startsAt: SLOT, endsAt: "2026-12-01T05:00:00.000Z", available: true },
    ],
  });
  api.quote.mockResolvedValue(quote());
  api.refundPolicy.mockResolvedValue(PLACEHOLDER_POLICY);
  api.create.mockResolvedValue(detail({ status: "payment_pending" }));
  api.pay.mockResolvedValue({
    orderId: "order_1",
    keyId: "rzp_fake_dev_key",
    amountPaise: 249900,
    currency: "INR",
    bookingCode: "TP-7K3Q9X",
  });
  api.fakeCapture.mockResolvedValue({
    outcome: "confirmed",
    booking: detail({ status: "confirmed" }),
  });
  api.get.mockResolvedValue(detail({ status: "confirmed" }));
  identity.listAddresses.mockResolvedValue([
    {
      id: "a1",
      label: "Home",
      line1: "12 Temple Road",
      line2: null,
      landmark: null,
      city: "Varanasi",
      state: "Uttar Pradesh",
      pincode: "221001",
      latitude: null,
      longitude: null,
      isDefault: true,
      createdAt: "2026-11-01T00:00:00Z",
    },
  ]);
  identity.listFamilyMembers.mockResolvedValue([]);
  identity.getMe.mockResolvedValue({ displayName: "Asha Verma" });
});

async function reachReview(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole("button", { name: "Continue" })); // mode -> slot
  // The first day, then the only available time.
  const days = screen.getByRole("group", { name: "Date" });
  await user.click(days.querySelector("button")!);
  await user.click(
    await screen.findByRole("button", { name: /\d{1,2}:\d{2}\s?[ap]m$/i }),
  );
  await user.click(screen.getByRole("button", { name: "Continue" })); // slot -> details
  await user.click(screen.getByRole("button", { name: "Continue" })); // details -> review
  await screen.findByTestId("quote-lines");
}

describe("BookingFlow: steps", () => {
  it("online skips the address step: How, Date and time, Details, Review, Pay", async () => {
    const user = userEvent.setup();
    renderWithIntl(<BookingFlow puja={online} />);
    expect(label()).toBe("Step 1 of 5 · How");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(label()).toBe("Step 2 of 5 · Date and time");
    await user.click(
      screen.getByRole("button", { name: "Continue" })
        .previousElementSibling as HTMLElement,
    );
    expect(label()).toBe("Step 1 of 5 · How");
  });

  it("offline adds an address step and cannot continue without one", async () => {
    const user = userEvent.setup();
    renderWithIntl(<BookingFlow puja={both} />);
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: /Pandit visits your home/ }));
    expect(screen.getByRole("radio", { name: /Standard pandit/ })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(label()).toBe("Step 2 of 6 · Address");
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    await user.click(await screen.findByRole("radio", { name: /Home/ }));
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(label()).toBe("Step 3 of 6 · Date and time");
  });

  it("shows only available or unavailable times and blocks continuing until one is chosen", async () => {
    const user = userEvent.setup();
    renderWithIntl(<BookingFlow puja={online} />);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(screen.getByRole("button", { name: "Continue" })).toBeDisabled();
    await user.click(
      screen.getByRole("group", { name: "Date" }).querySelector("button")!,
    );
    const unavailable = await screen.findByRole("button", { name: /not available/ });
    expect(unavailable).toBeDisabled();
    // Never a count of pandits or free slots.
    expect(screen.queryByText(/pandits? (left|available)/i)).toBeNull();
    expect(screen.queryByText(/\d+ (slots?|left)/i)).toBeNull();
    await user.click(screen.getByRole("button", { name: /\d:\d{2}\s?[ap]m$/i }));
    expect(screen.getByRole("button", { name: "Continue" })).toBeEnabled();
  });

  it("an offline mode that is not priced cannot be chosen", () => {
    renderWithIntl(
      <BookingFlow
        puja={{
          ...online,
          modes: [{ mode: "offline", durationMinutes: 60, basePricePaise: 1 }],
        }}
      />,
    );
    expect(screen.getByRole("radio", { name: /Online, by video/ })).toBeDisabled();
  });
});

describe("BookingFlow: review", () => {
  it("shows the itemised quote, the GST-inclusive total, the countdown and the cancellation policy", async () => {
    const user = userEvent.setup();
    renderWithIntl(<BookingFlow puja={online} />);
    await reachReview(user);
    expect(label()).toBe("Step 4 of 5 · Review");
    expect(screen.getByTestId("quote-total")).toHaveTextContent("₹2,499");
    expect(screen.getByText("Base price")).toBeInTheDocument();
    expect(screen.getByTestId("quote-countdown")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "Cancellation and refunds" }),
    ).toBeInTheDocument();
    expect(api.quote).toHaveBeenCalledWith(
      expect.objectContaining({ pujaTypeId: "p1", mode: "online", scheduledFor: SLOT }),
    );
  });

  it("keeps the cancellation summary numberless while the policy is a placeholder", async () => {
    const user = userEvent.setup();
    renderWithIntl(<BookingFlow puja={online} />);
    await reachReview(user);
    await waitFor(() => expect(api.refundPolicy).toHaveBeenCalled());
    const box = screen.getByTestId("cancellation-policy");
    expect(box).toHaveTextContent(
      "Cancel before a pandit is assigned for the best refund.",
    );
    expect(box).not.toHaveTextContent("%");
  });

  it("shows the refund percentages once the business has confirmed the policy", async () => {
    const user = userEvent.setup();
    api.refundPolicy.mockResolvedValue({ ...PLACEHOLDER_POLICY, isPlaceholder: false });
    renderWithIntl(<BookingFlow puja={online} />);
    await reachReview(user);
    const box = screen.getByTestId("cancellation-policy");
    await waitFor(() => expect(box).toHaveTextContent("100% refund"));
    expect(box).toHaveTextContent("more than 24 hours before the puja");
    expect(box).toHaveTextContent("25% refund");
    expect(box).toHaveTextContent("Once the puja has started: 0% refund.");
  });

  it("fails soft when the policy call errors", async () => {
    const user = userEvent.setup();
    api.refundPolicy.mockRejectedValue(new Error("down"));
    renderWithIntl(<BookingFlow puja={online} />);
    await reachReview(user);
    await waitFor(() => expect(api.refundPolicy).toHaveBeenCalled());
    expect(screen.getByTestId("cancellation-policy")).not.toHaveTextContent("%");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("explains the backend's city_band_default flag and ignores the old name", async () => {
    const user = userEvent.setup();
    api.quote.mockResolvedValueOnce(quote({ flags: ["city_band_default"] }));
    renderWithIntl(<BookingFlow puja={online} />);
    await reachReview(user);
    expect(await screen.findByText(/special rate for your city/)).toBeInTheDocument();
  });

  it("does not show copy for the pre-backend flag name", async () => {
    const user = userEvent.setup();
    api.quote.mockResolvedValueOnce(quote({ flags: ["unknown_city_default_band"] }));
    renderWithIntl(<BookingFlow puja={online} />);
    await reachReview(user);
    expect(screen.queryByText(/special rate for your city/)).toBeNull();
  });

  it("an expired quote blocks paying until the price is refreshed", async () => {
    const user = userEvent.setup();
    api.quote.mockResolvedValueOnce(quote({ expiresAt: "2000-01-01T00:00:00.000Z" }));
    renderWithIntl(<BookingFlow puja={online} />);
    await reachReview(user);
    expect(await screen.findByText(/This price has expired/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue to payment" })).toBeDisabled();
    api.quote.mockResolvedValueOnce(quote({ totalPaise: 260000 }));
    await user.click(screen.getByRole("button", { name: "Refresh price" }));
    await waitFor(() =>
      expect(screen.getByTestId("quote-total")).toHaveTextContent("₹2,600"),
    );
    expect(
      screen.getByText(/The price has changed since you last looked/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue to payment" })).toBeEnabled();
  });

  it("tells the customer to pick another time when the slot was taken", async () => {
    const user = userEvent.setup();
    api.quote.mockRejectedValueOnce(
      new IdentityApiError({ status: 409, code: "SLOT_UNAVAILABLE", message: "taken" }),
    );
    renderWithIntl(<BookingFlow puja={online} />);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(
      screen.getByRole("group", { name: "Date" }).querySelector("button")!,
    );
    await user.click(await screen.findByRole("button", { name: /\d:\d{2}\s?[ap]m$/i }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "That time was just taken",
    );
    await user.click(screen.getByRole("button", { name: "Choose another time" }));
    expect(label()).toBe("Step 2 of 5 · Date and time");
  });
});

describe("BookingFlow: payment", () => {
  async function reachPay(user: ReturnType<typeof userEvent.setup>) {
    await reachReview(user);
    await user.click(screen.getByRole("button", { name: "Continue to payment" }));
    expect(label()).toBe("Step 5 of 5 · Pay");
  }

  it("fake provider: creates, pays, captures and goes to the booking page", async () => {
    const user = userEvent.setup();
    renderWithIntl(<BookingFlow puja={online} />);
    await reachPay(user);
    await user.click(screen.getByRole("button", { name: "Pay ₹2,499" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/account/bookings/b1/booked"));
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.create.mock.calls[0]![1]).toEqual(expect.any(String));
    expect(api.pay).toHaveBeenCalledWith("b1", expect.any(String));
    // Fake mode: one call by bookingId, no razorpay signature, no /payments/verify.
    expect(api.fakeCapture).toHaveBeenCalledWith({ bookingId: "b1" });
    expect(api.verify).not.toHaveBeenCalled();
  });

  it("the order is ready before the click: Pay opens Checkout without asking the API again", async () => {
    const user = userEvent.setup();
    renderWithIntl(<BookingFlow puja={online} />);
    await reachPay(user);
    await waitFor(() => expect(api.pay).toHaveBeenCalledTimes(1));
    expect(api.create).toHaveBeenCalledTimes(1);
    await user.click(screen.getByRole("button", { name: "Pay ₹2,499" }));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.pay).toHaveBeenCalledTimes(1);
  });

  it("closing the payment window lands on the payment-not-completed page", async () => {
    const user = userEvent.setup();
    api.pay.mockResolvedValue({
      orderId: "order_1",
      keyId: "rzp_test_abc",
      amountPaise: 249900,
      currency: "INR",
      bookingCode: "TP-7K3Q9X",
    });
    window.Razorpay = class {
      constructor(private options: { modal?: { ondismiss?: () => void } }) {}
      on() {}
      open() {
        this.options.modal?.ondismiss?.();
      }
    } as unknown as typeof window.Razorpay;
    try {
      renderWithIntl(<BookingFlow puja={online} />);
      await reachPay(user);
      await user.click(screen.getByRole("button", { name: "Pay ₹2,499" }));
      await waitFor(() =>
        expect(push).toHaveBeenCalledWith(
          "/account/bookings/b1/payment-dropped?reason=closed",
        ),
      );
    } finally {
      delete window.Razorpay;
    }
  });

  it("a double click starts one attempt only", async () => {
    const user = userEvent.setup();
    let release!: (v: unknown) => void;
    api.create.mockReturnValue(new Promise((r) => (release = r)));
    renderWithIntl(<BookingFlow puja={online} />);
    await reachPay(user);
    const pay = screen.getByRole("button", { name: "Pay ₹2,499" });
    await user.dblClick(pay);
    expect(api.create).toHaveBeenCalledTimes(1);
    await act(async () => release(detail({ status: "payment_pending" })));
    await waitFor(() => expect(push).toHaveBeenCalled());
    expect(api.create).toHaveBeenCalledTimes(1);
  });

  it("PAYMENTS_NOT_CONFIGURED shows a friendly state instead of an error", async () => {
    const user = userEvent.setup();
    api.pay.mockRejectedValue(
      new IdentityApiError({
        status: 503,
        code: "PAYMENTS_NOT_CONFIGURED",
        message: "no",
      }),
    );
    renderWithIntl(<BookingFlow puja={online} />);
    await reachPay(user);
    await user.click(screen.getByRole("button", { name: "Pay ₹2,499" }));
    expect(await screen.findByTestId("pay-not-configured")).toHaveTextContent(
      "Payments are not available yet",
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(push).not.toHaveBeenCalled();
  });

  it("QUOTE_EXPIRED on pay goes back to review with the new price to confirm", async () => {
    const user = userEvent.setup();
    // The order is got ahead of the click, so the first (silent) attempt and the click both hit it.
    const expired = () =>
      new IdentityApiError({ status: 409, code: "QUOTE_EXPIRED", message: "expired" });
    api.pay.mockRejectedValueOnce(expired()).mockRejectedValueOnce(expired());
    renderWithIntl(<BookingFlow puja={online} />);
    await reachPay(user);
    api.quote.mockResolvedValueOnce(quote({ totalPaise: 260000 }));
    await user.click(screen.getByRole("button", { name: "Pay ₹2,499" }));
    await waitFor(() => expect(label()).toBe("Step 4 of 5 · Review"));
    await waitFor(() =>
      expect(screen.getByTestId("quote-total")).toHaveTextContent("₹2,600"),
    );
    expect(
      screen.getByText(/The price has changed since you last looked/),
    ).toBeInTheDocument();
    expect(push).not.toHaveBeenCalled();
    // The backend re-priced the same booking: paying again does not create a second one.
    await user.click(screen.getByRole("button", { name: "Continue to payment" }));
    await user.click(await screen.findByRole("button", { name: "Pay ₹2,600" }));
    await waitFor(() => expect(push).toHaveBeenCalledWith("/account/bookings/b1/booked"));
    expect(api.create).toHaveBeenCalledTimes(1);
    expect(api.pay).toHaveBeenCalledTimes(3);
  });

  it("a capture that could not confirm shows the refund message, never success or a spinner", async () => {
    const user = userEvent.setup();
    api.fakeCapture.mockResolvedValue({
      outcome: "refund_queued",
      booking: detail({
        status: "payment_pending",
        refunds: [
          {
            id: "r1",
            amountPaise: 249900,
            status: "requested",
            createdAt: "2026-11-26T05:00:00Z",
          },
        ],
      }),
    });
    renderWithIntl(<BookingFlow puja={online} />);
    await reachPay(user);
    await user.click(screen.getByRole("button", { name: "Pay ₹2,499" }));
    const notice = await screen.findByTestId("pay-refunded");
    expect(notice).toHaveTextContent(
      "Your payment could not confirm this booking. A full refund has been started and will reach your account in 5-7 working days. You can book again.",
    );
    expect(
      within(notice).getByRole("link", { name: "Back to the puja" }),
    ).toHaveAttribute("href", "/pujas/ganesh-puja");
    expect(
      within(notice).getByRole("link", { name: "View booking details" }),
    ).toHaveAttribute("href", "/account/bookings/b1");
    expect(push).not.toHaveBeenCalled();
    expect(screen.queryByText("Please wait…")).toBeNull();
    expect(screen.getByRole("button", { name: "Pay ₹2,499" })).toBeDisabled();
  });

  it("PUJA_NOT_BOOKABLE on create shows its copy with a way back to the puja", async () => {
    const user = userEvent.setup();
    api.create.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "PUJA_NOT_BOOKABLE", message: "no" }),
    );
    renderWithIntl(<BookingFlow puja={online} />);
    await reachPay(user);
    await user.click(screen.getByRole("button", { name: "Pay ₹2,499" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This puja can’t be booked right now.",
    );
    expect(screen.getAllByRole("link", { name: "Back to the puja" }).length).toBe(2);
  });

  it("PUJA_NOT_BOOKABLE on the quote shows its copy and a way back, no pointless retry", async () => {
    const user = userEvent.setup();
    api.quote.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "PUJA_NOT_BOOKABLE", message: "no" }),
    );
    renderWithIntl(<BookingFlow puja={online} />);
    await user.click(screen.getByRole("button", { name: "Continue" }));
    const days = screen.getByRole("group", { name: "Date" });
    await user.click(days.querySelector("button")!);
    await user.click(
      await screen.findByRole("button", { name: /\d{1,2}:\d{2}\s?[ap]m$/i }),
    );
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "Continue" }));
    const box = await screen.findByTestId("review-not-bookable");
    expect(box).toHaveTextContent("This puja can’t be booked right now.");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    expect(
      screen.getAllByRole("link", { name: "Back to the puja" }).length,
    ).toBeGreaterThan(0);
  });
});

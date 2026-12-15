import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import type { BookingsApi } from "@/lib/api/bookings";
import { renderWithIntl } from "@/test/intl";
import { BookingConfirmedView } from "./booking-confirmed";
import { PaymentDroppedView } from "./payment-dropped";
import { detail } from "./test-utils";

const nav = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn() }));
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => nav,
  usePathname: () => "/",
}));

type MockedApi = BookingsApi & { [K in keyof BookingsApi]: Mock };
const apiWith = (booking = detail()): MockedApi =>
  ({
    get: vi.fn().mockResolvedValue(booking),
    pay: vi.fn().mockResolvedValue({
      orderId: "order_1",
      keyId: "rzp_test_abc",
      amountPaise: 249900,
      currency: "INR",
      bookingCode: "TP-7K3Q9X",
    }),
    verify: vi.fn().mockResolvedValue(detail({ status: "confirmed" })),
    create: vi.fn(),
    fakeCapture: vi.fn(),
  }) as unknown as MockedApi;

beforeEach(() => vi.clearAllMocks());

describe("BookingConfirmedView: Pooja booked", () => {
  it("celebrates, and shows what was booked, when, where and what was paid", async () => {
    renderWithIntl(<BookingConfirmedView id="b1" api={apiWith()} />);
    expect(await screen.findByTestId("booked-title")).toHaveTextContent(
      "Your puja is booked!",
    );
    expect(screen.getByTestId("booked-code")).toHaveTextContent("Booking TP-7K3Q9X");
    expect(screen.getByText("Ganesh Puja")).toBeInTheDocument();
    expect(screen.getByText(/12 Temple Road, Varanasi/)).toBeInTheDocument();
    expect(screen.getByText("Asha Rao")).toBeInTheDocument();
    expect(screen.getByTestId("booked-amount")).toHaveTextContent("₹2,499");
    expect(screen.getByRole("link", { name: "View my booking" })).toHaveAttribute(
      "href",
      "/account/bookings/b1",
    );
    expect(screen.getByRole("link", { name: "Book another puja" })).toHaveAttribute(
      "href",
      "/pujas",
    );
  });

  it("says it is confirming while the payment is still being confirmed", async () => {
    renderWithIntl(
      <BookingConfirmedView
        id="b1"
        api={apiWith(detail({ status: "payment_pending" }))}
      />,
    );
    expect(await screen.findByTestId("booked-title")).toHaveTextContent(
      "Payment received",
    );
  });

  it("shows no celebration for a booking that was cancelled", async () => {
    renderWithIntl(
      <BookingConfirmedView id="b1" api={apiWith(detail({ status: "cancelled" }))} />,
    );
    expect(await screen.findByText("This booking is not active")).toBeInTheDocument();
    expect(screen.queryByTestId("booked-title")).toBeNull();
  });
});

describe("PaymentDroppedView: payment not completed", () => {
  const pending = () => detail({ status: "payment_pending", payment: null });

  it("says nothing is booked, that money taken comes back, and holds the time", async () => {
    renderWithIntl(
      <PaymentDroppedView id="b1" reason="closed" api={apiWith(pending())} />,
    );
    expect(await screen.findByTestId("dropped-title")).toHaveTextContent(
      "Payment not completed",
    );
    expect(screen.getByText(/nothing has been booked yet/)).toBeInTheDocument();
    expect(
      screen.getByText(/returned to your account automatically/),
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Try payment again/ })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to my bookings" })).toBeInTheDocument();
  });

  it("uses the failure wording when the payment itself failed", async () => {
    renderWithIntl(
      <PaymentDroppedView id="b1" reason="failed" api={apiWith(pending())} />,
    );
    expect(await screen.findByTestId("dropped-title")).toHaveTextContent(
      "Payment didn’t go through",
    );
  });

  it("retries the same booking and goes to the booked page once paid", async () => {
    const user = userEvent.setup();
    const api = apiWith(pending());
    const checkout = vi.fn().mockResolvedValue({
      kind: "success",
      payment: {
        razorpay_order_id: "order_1",
        razorpay_payment_id: "pay_1",
        razorpay_signature: "sig",
      },
    });
    renderWithIntl(
      <PaymentDroppedView id="b1" reason="closed" api={api} checkout={checkout} />,
    );
    await user.click(await screen.findByRole("button", { name: /Try payment again/ }));
    await waitFor(() =>
      expect(nav.replace).toHaveBeenCalledWith("/account/bookings/b1/booked"),
    );
    expect(api.create).not.toHaveBeenCalled();
    expect(api.pay).toHaveBeenCalledWith("b1", expect.any(String));
  });

  it("stays on the page when the window is closed again", async () => {
    const user = userEvent.setup();
    const checkout = vi.fn().mockResolvedValue({ kind: "closed", failure: null });
    renderWithIntl(
      <PaymentDroppedView
        id="b1"
        reason="closed"
        api={apiWith(pending())}
        checkout={checkout}
      />,
    );
    await user.click(await screen.findByRole("button", { name: /Try payment again/ }));
    expect(await screen.findByText(/closed again/)).toBeInTheDocument();
    expect(nav.replace).not.toHaveBeenCalled();
  });

  it("offers a fresh booking, not a retry, once the seat was released", async () => {
    renderWithIntl(
      <PaymentDroppedView
        id="b1"
        reason="closed"
        api={apiWith(detail({ status: "cancelled" }))}
      />,
    );
    await screen.findByTestId("dropped-title");
    expect(screen.queryByRole("button", { name: /Try payment again/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Choose a time again" })).toHaveAttribute(
      "href",
      "/pujas/ganesh-puja/book",
    );
  });

  it("turns into good news when the payment was confirmed after all", async () => {
    renderWithIntl(
      <PaymentDroppedView
        id="b1"
        reason="closed"
        api={apiWith(detail({ status: "confirmed" }))}
      />,
    );
    expect(await screen.findByTestId("dropped-paid")).toBeInTheDocument();
  });
});

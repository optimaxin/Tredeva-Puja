import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import type {
  ChadawaQuote,
  ChadawaView,
  Offering,
  SplitOrder,
  TempleSummary,
} from "@/lib/temples/types";
import { renderWithIntl } from "@/test/intl";
import { ChadawaCheckout } from "./chadawa-checkout";

const temple: TempleSummary = {
  id: "t1",
  slug: "kashi",
  name: "Kashi Temple",
  nameHi: null,
  legalName: "Shri Kashi Trust",
  city: "Varanasi",
  state: "Uttar Pradesh",
  deitySlugs: ["shiva"],
  images: [],
  latitude: null,
  longitude: null,
  description: null,
  descriptionHi: null,
};
const fixed: Offering = {
  id: "o-fixed",
  slug: "flowers",
  name: "Flowers",
  nameHi: null,
  description: "Fresh garlands",
  descriptionHi: null,
  amountPaise: 25_100,
  minPaise: 25_100,
  maxPaise: 25_100,
};
const custom: Offering = {
  ...fixed,
  id: "o-custom",
  slug: "dan",
  name: "Donation",
  amountPaise: null,
  minPaise: 10_100,
  maxPaise: 500_000,
};
const quote = (over: Partial<ChadawaQuote> = {}): ChadawaQuote => ({
  quoteId: "q1",
  offeringPaise: 25_100,
  feePaise: 1_500,
  feeGstPaise: 229,
  totalPaise: 26_600,
  currency: "INR",
  expiresAt: "2099-01-01T00:00:00.000Z",
  ...over,
});
const order: SplitOrder = {
  orderId: "order_1",
  keyId: "rzp_test_abc",
  amountPaise: 26_600,
  currency: "INR",
  reference: "TC-ABC123",
  prefill: { name: "Asha", email: null, contact: null },
};
const paid: ChadawaView = {
  id: "c1",
  reference: "TC-ABC123",
  status: "paid",
  temple: { id: "t1", slug: "kashi", name: "Kashi Temple", nameHi: null },
  offering: { id: "o-fixed", name: "Flowers", nameHi: null },
  offeringPaise: 25_100,
  feePaise: 1_500,
  totalPaise: 26_600,
  currency: "INR",
  sankalpNames: "Asha Rao",
  paidAt: "2026-12-01T05:00:00.000Z",
  createdAt: "2026-12-01T04:59:00.000Z",
  receipt: { available: false, number: null, url: null },
};
const apiError = (code: string, status = 409) =>
  new IdentityApiError({ status, code: code as never, message: code });

function setup(over: Record<string, unknown> = {}) {
  const api = {
    list: vi.fn().mockResolvedValue({ items: [temple], nextCursor: null }),
    offerings: vi.fn().mockResolvedValue({ items: [fixed, custom] }),
    quote: vi.fn().mockResolvedValue(quote()),
    pay: vi.fn().mockResolvedValue(order),
    verify: vi.fn().mockResolvedValue(paid),
    fakeCapture: vi.fn(),
    offeringsMine: vi.fn(),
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

async function toOffering(user: ReturnType<typeof userEvent.setup>) {
  await user.click(await screen.findByRole("radio", { name: /Kashi Temple/ }));
  await user.click(screen.getByRole("button", { name: "Continue" }));
  await screen.findByRole("radio", { name: /Flowers/ });
}

describe("ChadawaCheckout: choosing an offering and an amount", () => {
  it("validates a custom amount against the offering's min and max before anything is quoted", async () => {
    const user = userEvent.setup();
    const { api, checkout } = setup();
    renderWithIntl(<ChadawaCheckout api={api} checkout={checkout} />);
    await toOffering(user);
    const next = screen.getByRole("button", { name: "Continue" });
    expect(next).toBeDisabled(); // nothing chosen yet

    await user.click(screen.getByRole("radio", { name: /Donation/ }));
    const amount = screen.getByLabelText(/Amount in rupees/);
    expect(next).toBeDisabled(); // custom, no amount yet

    await user.type(amount, "50");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The smallest amount is ₹101.",
    );
    expect(next).toBeDisabled();

    await user.clear(amount);
    await user.type(amount, "5001");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The largest amount is ₹5,000.",
    );
    expect(next).toBeDisabled();

    await user.clear(amount);
    await user.type(amount, "12.345");
    expect(await screen.findByRole("alert")).toHaveTextContent("valid amount in rupees");

    await user.clear(amount);
    await user.type(amount, "501");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(next).toBeEnabled();
    expect(api.quote).not.toHaveBeenCalled();
  });

  it("sends a custom amount in paise, and a fixed offering without any amount", async () => {
    const user = userEvent.setup();
    const { api, checkout } = setup();
    renderWithIntl(<ChadawaCheckout api={api} checkout={checkout} />);
    await toOffering(user);
    await user.click(screen.getByRole("radio", { name: /Donation/ }));
    await user.type(screen.getByLabelText(/Amount in rupees/), "501");
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "See the total" }));
    await waitFor(() => expect(api.quote).toHaveBeenCalledTimes(1));
    expect(api.quote.mock.calls[0]![0]).toEqual({
      templeId: "t1",
      offeringId: "o-custom",
      amountPaise: 50_100,
      sankalpNames: undefined,
    });
    expect(typeof api.quote.mock.calls[0]![1]).toBe("string");
  });
});

describe("ChadawaCheckout: quote, payment and success", () => {
  it("skips to the offering from a temple link, quotes with the names, shows the lines, pays the total and verifies", async () => {
    const user = userEvent.setup();
    const { api, checkout } = setup();
    renderWithIntl(
      <ChadawaCheckout
        api={api}
        checkout={checkout}
        initialTempleSlug="kashi"
        initialOfferingId="o-fixed"
      />,
    );
    // pre-chosen: the Flowers radio is already checked and we are on the offering step
    expect(await screen.findByRole("radio", { name: /Flowers/ })).toBeChecked();
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.type(screen.getByLabelText("Name 1"), "Asha Rao");
    await user.click(screen.getByRole("button", { name: "See the total" }));

    const lines = await screen.findByTestId("chadawa-quote");
    expect(within(lines).getByTestId("quote-offering")).toHaveTextContent("₹251");
    expect(within(lines).getByTestId("quote-fee")).toHaveTextContent("₹15");
    expect(within(lines).getByTestId("quote-total")).toHaveTextContent("₹266");
    expect(api.quote.mock.calls[0]![0]).toEqual({
      templeId: "t1",
      offeringId: "o-fixed",
      sankalpNames: "Asha Rao",
    });

    await user.click(screen.getByRole("button", { name: "Pay ₹266" }));
    expect(await screen.findByTestId("chadawa-success")).toBeInTheDocument();
    expect(api.pay).toHaveBeenCalledWith("q1", expect.any(String));
    expect(checkout).toHaveBeenCalledWith(
      expect.objectContaining({
        amount: 26_600,
        order_id: "order_1",
        key: "rzp_test_abc",
      }),
    );
    expect(api.verify).toHaveBeenCalledWith({
      quoteId: "q1",
      razorpayOrderId: "order_1",
      razorpayPaymentId: "pay_1",
      razorpaySignature: "sig_1",
    });
    const success = screen.getByTestId("chadawa-success");
    expect(within(success).getByTestId("success-reference")).toHaveTextContent(
      "TC-ABC123",
    );
    expect(within(success).getByTestId("view-offering")).toHaveTextContent("₹251");
    expect(within(success).getByTestId("view-fee")).toHaveTextContent("₹15");
    expect(within(success).getByTestId("view-total")).toHaveTextContent("₹266");
    expect(within(success).getByTestId("receipt-hint")).toHaveTextContent(
      "being prepared",
    );
  });

  it("does not let an inconsistent quote be paid", async () => {
    const user = userEvent.setup();
    const { api, checkout } = setup({
      quote: vi.fn().mockResolvedValue(quote({ totalPaise: 27_000 })),
    });
    renderWithIntl(
      <ChadawaCheckout
        api={api}
        checkout={checkout}
        initialTempleSlug="kashi"
        initialOfferingId="o-fixed"
      />,
    );
    await screen.findByRole("radio", { name: /Flowers/ });
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "See the total" }));
    expect(await screen.findByTestId("quote-inconsistent")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Pay ₹270" })).toBeDisabled();
    expect(checkout).not.toHaveBeenCalled();
  });

  it("shows the fresh quote the API sent in details.quote when the price expired at payment, without asking again", async () => {
    const user = userEvent.setup();
    const { api, checkout } = setup();
    api.pay.mockRejectedValueOnce(
      new IdentityApiError({
        status: 409,
        code: "QUOTE_EXPIRED",
        message: "x",
        details: { quote: quote({ quoteId: "q2", feePaise: 1_600, totalPaise: 26_700 }) },
      }),
    );
    renderWithIntl(
      <ChadawaCheckout
        api={api}
        checkout={checkout}
        initialTempleSlug="kashi"
        initialOfferingId="o-fixed"
      />,
    );
    await screen.findByRole("radio", { name: /Flowers/ });
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "See the total" }));
    await user.click(await screen.findByRole("button", { name: "Pay ₹266" }));
    expect(await screen.findByRole("button", { name: "Pay ₹267" })).toBeInTheDocument();
    expect(
      screen.getByText(/The price expired, so we got a new one/),
    ).toBeInTheDocument();
    expect(api.quote).toHaveBeenCalledTimes(1);
    expect(checkout).not.toHaveBeenCalled();
    // paying the new quote uses its id
    await user.click(screen.getByRole("button", { name: "Pay ₹267" }));
    await screen.findByTestId("chadawa-success");
    expect(api.pay).toHaveBeenLastCalledWith("q2", expect.any(String));
  });

  it("asks for a new quote with a new key when QUOTE_EXPIRED carries none", async () => {
    const user = userEvent.setup();
    const { api, checkout } = setup();
    api.pay.mockRejectedValueOnce(apiError("QUOTE_EXPIRED"));
    api.quote
      .mockResolvedValueOnce(quote())
      .mockResolvedValueOnce(
        quote({ quoteId: "q2", feePaise: 1_600, totalPaise: 26_700 }),
      );
    renderWithIntl(
      <ChadawaCheckout
        api={api}
        checkout={checkout}
        initialTempleSlug="kashi"
        initialOfferingId="o-fixed"
      />,
    );
    await screen.findByRole("radio", { name: /Flowers/ });
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "See the total" }));
    await user.click(await screen.findByRole("button", { name: "Pay ₹266" }));
    expect(await screen.findByRole("button", { name: "Pay ₹267" })).toBeInTheDocument();
    expect(api.quote).toHaveBeenCalledTimes(2);
    expect(api.quote.mock.calls[1]![1]).not.toBe(api.quote.mock.calls[0]![1]);
  });

  it("explains a temple that stopped being bookable and offers another", async () => {
    const user = userEvent.setup();
    const { api, checkout } = setup({
      quote: vi.fn().mockRejectedValue(apiError("TEMPLE_NOT_BOOKABLE")),
    });
    renderWithIntl(
      <ChadawaCheckout
        api={api}
        checkout={checkout}
        initialTempleSlug="kashi"
        initialOfferingId="o-fixed"
      />,
    );
    await screen.findByRole("radio", { name: /Flowers/ });
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "See the total" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "can’t take bookings or offerings right now",
    );
    await user.click(screen.getByRole("button", { name: "Choose another temple" }));
    expect(
      await screen.findByRole("heading", { name: "Choose a temple" }),
    ).toBeInTheDocument();
  });

  it("shows the confirming state, not a failure, when the popup paid but verification could not be reached", async () => {
    const user = userEvent.setup();
    const { api, checkout } = setup();
    api.verify.mockRejectedValue(
      new IdentityApiError({ status: 0, code: "NETWORK_ERROR", message: "x" }),
    );
    renderWithIntl(
      <ChadawaCheckout
        api={api}
        checkout={checkout}
        initialTempleSlug="kashi"
        initialOfferingId="o-fixed"
      />,
    );
    await screen.findByRole("radio", { name: /Flowers/ });
    await user.click(screen.getByRole("button", { name: "Continue" }));
    await user.click(screen.getByRole("button", { name: "See the total" }));
    await user.click(await screen.findByRole("button", { name: "Pay ₹266" }));
    expect(await screen.findByTestId("pay-confirming")).toHaveTextContent("TC-ABC123");
    expect(screen.queryByTestId("chadawa-success")).toBeNull();
  });

  it("with no verified temples it says so and invents none", async () => {
    const { api, checkout } = setup({
      list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }),
    });
    renderWithIntl(<ChadawaCheckout api={api} checkout={checkout} />);
    expect(await screen.findByTestId("no-temples")).toHaveTextContent(
      "No temples are open for offerings yet",
    );
    expect(screen.queryByRole("radio")).toBeNull();
  });
});

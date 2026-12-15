import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { SubscriptionView } from "./subscription-view";

const active = {
  premium: true,
  source: "subscription" as const,
  subscription: {
    id: "s1",
    planCode: "premium_monthly",
    status: "active" as const,
    currentPeriodEnd: "2026-12-31T10:00:00.000Z",
  },
};
const charge = (over = {}) => ({
  id: "c1",
  amountPaise: 9900,
  currency: "INR",
  status: "captured",
  paidAt: "2026-11-30T10:00:00.000Z",
  ...over,
});

function makeApi(me: unknown = active, charges = [charge()]) {
  return {
    me: vi.fn().mockResolvedValue(me),
    charges: vi.fn().mockResolvedValue({ items: charges }),
    cancel: vi.fn().mockResolvedValue({}),
  };
}

describe("SubscriptionView", () => {
  it("shows status, plan, renewal date and the charges", async () => {
    renderWithIntl(<SubscriptionView api={makeApi()} />);
    const card = await screen.findByTestId("subscription-card");
    expect(card).toHaveTextContent("Active");
    expect(card).toHaveTextContent("Premium monthly");
    expect(card).toHaveTextContent("Renews on");
    expect(screen.getByTestId("period-end")).toHaveTextContent("2026");
    const charges = screen.getByTestId("charges");
    expect(charges).toHaveTextContent("₹99");
    expect(charges).toHaveTextContent("Paid");
    expect(charges).toHaveTextContent("not tax invoices");
  });

  it("cancels at the end of the cycle after a confirmation, then shows it as scheduled", async () => {
    const api = makeApi();
    renderWithIntl(<SubscriptionView api={api} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Cancel subscription" }),
    );
    expect(api.cancel).not.toHaveBeenCalled();
    expect(screen.getByRole("group", { name: "Confirm cancellation" })).toHaveTextContent(
      "stays active until",
    );
    api.me.mockResolvedValue({
      ...active,
      subscription: { ...active.subscription, cancelAtCycleEnd: true },
    });
    await userEvent.click(
      screen.getByRole("button", { name: "Yes, cancel at the end of the period" }),
    );
    await waitFor(() => expect(api.cancel).toHaveBeenCalledWith("s1", true));
    expect(
      await screen.findByText(/Cancelled\. Your access continues until/),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Cancel subscription" }),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("subscription-card")).toHaveTextContent("Access until");
  });

  it("keeping the subscription closes the confirmation", async () => {
    const api = makeApi();
    renderWithIntl(<SubscriptionView api={api} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Cancel subscription" }),
    );
    await userEvent.click(screen.getByRole("button", { name: "Keep my subscription" }));
    expect(
      screen.queryByRole("group", { name: "Confirm cancellation" }),
    ).not.toBeInTheDocument();
    expect(api.cancel).not.toHaveBeenCalled();
  });

  it("a halted subscription explains the failed payment and offers no cancel", async () => {
    renderWithIntl(
      <SubscriptionView
        api={makeApi({
          ...active,
          subscription: { ...active.subscription, status: "halted" },
        })}
      />,
    );
    const card = await screen.findByTestId("subscription-card");
    expect(card).toHaveTextContent("Payment failed");
    expect(card).toHaveTextContent("renewal is paused");
    expect(
      screen.queryByRole("button", { name: "Cancel subscription" }),
    ).not.toBeInTheDocument();
  });

  it("no subscription: a call to action for the premium page", async () => {
    renderWithIntl(<SubscriptionView api={makeApi({ premium: false, source: null })} />);
    const none = await screen.findByTestId("subscription-none");
    expect(within(none).getByRole("link")).toHaveAttribute("href", "/premium");
  });

  it("an admin grant shows complimentary access", async () => {
    renderWithIntl(
      <SubscriptionView
        api={makeApi(
          {
            premium: true,
            source: "grant",
            currentPeriodEnd: "2027-01-10T00:00:00.000Z",
          },
          [],
        )}
      />,
    );
    expect(await screen.findByTestId("subscription-card")).toHaveTextContent(
      "complimentary premium access until",
    );
    expect(screen.getByTestId("charges")).toHaveTextContent("No payments yet");
  });

  it("shows a retryable error when the subscription cannot load", async () => {
    const api = makeApi();
    api.me.mockRejectedValueOnce(new Error("boom"));
    renderWithIntl(<SubscriptionView api={api} />);
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("subscription-card")).toBeInTheDocument();
  });
});

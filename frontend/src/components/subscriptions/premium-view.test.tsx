import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import type { Plan } from "@/lib/subscriptions/types";
import { renderWithIntl } from "@/test/intl";
import { PremiumView } from "./premium-view";

const session = vi.hoisted(() => ({
  value: {
    status: "authenticated",
    me: { displayName: "A", email: null, phone: "+911", phoneVerified: true },
  } as {
    status: string;
    me: {
      displayName: string | null;
      email: string | null;
      phone: string | null;
      phoneVerified: boolean;
    } | null;
  },
}));
vi.mock("@/lib/session", () => ({ useSession: () => session.value }));
vi.mock("@/components/auth/phone-verification", () => ({
  PhoneVerification: () => <div data-testid="phone-verification" />,
}));

const plans: Plan[] = [
  {
    code: "premium_monthly",
    period: "monthly",
    amountPaise: 9900,
    currency: "INR",
    perks: [],
  },
  {
    code: "premium_yearly",
    period: "yearly",
    amountPaise: 79900,
    currency: "INR",
    perks: [],
  },
];
const created = {
  subscriptionId: "s1",
  providerSubscriptionId: "sub_1",
  keyId: "rzp_test",
};

function makeApi(over: Record<string, unknown> = {}) {
  return {
    me: vi.fn().mockResolvedValue({ premium: false, source: null }),
    subscribe: vi.fn().mockResolvedValue(created),
    verify: vi.fn().mockResolvedValue({ id: "s1", status: "authenticated" }),
    plans: vi.fn().mockResolvedValue(plans),
    ...over,
  };
}
const ok = {
  kind: "success" as const,
  payment: {
    razorpayPaymentId: "p",
    razorpaySubscriptionId: "sub_1",
    razorpaySignature: "sig",
  },
};

beforeEach(() => {
  session.value = {
    status: "authenticated",
    me: { displayName: "A", email: null, phone: "+911", phoneVerified: true },
  };
});

describe("PremiumView", () => {
  it("shows both plans with prices, the yearly saving and the per-month equivalent", () => {
    renderWithIntl(<PremiumView plans={plans} api={makeApi()} checkout={vi.fn()} />);
    expect(
      within(screen.getByTestId("plan-monthly")).getByText(/₹99/),
    ).toBeInTheDocument();
    const yearly = screen.getByTestId("plan-yearly");
    expect(within(yearly).getByText(/₹799/)).toBeInTheDocument();
    expect(yearly).toHaveTextContent("Save 33%");
    expect(yearly).toHaveTextContent("₹66.58");
  });

  it("asks anonymous visitors to sign in instead of subscribing", () => {
    session.value = { status: "anonymous", me: null };
    renderWithIntl(<PremiumView plans={plans} api={makeApi()} checkout={vi.fn()} />);
    const link = within(screen.getByTestId("plan-monthly")).getByRole("link");
    expect(link.getAttribute("href")).toContain("/sign-in");
    expect(
      screen.queryByRole("button", { name: "Choose this plan" }),
    ).not.toBeInTheDocument();
  });

  it("subscribes with an idempotency key, opens checkout, verifies as a hint and confirms by polling", async () => {
    const api = makeApi();
    const checkout = vi.fn().mockResolvedValue(ok);
    const poll = vi
      .fn()
      .mockResolvedValue({
        kind: "premium",
        me: { premium: true, source: "subscription" },
      });
    renderWithIntl(
      <PremiumView plans={plans} api={api} checkout={checkout} poll={poll} />,
    );
    await userEvent.click(within(screen.getByTestId("plan-yearly")).getByRole("button"));
    expect(await screen.findByTestId("premium-active")).toHaveTextContent(
      "You are a premium member",
    );
    expect(api.subscribe).toHaveBeenCalledWith("premium_yearly", expect.any(String));
    expect(api.subscribe.mock.calls[0]![1].length).toBeGreaterThan(8);
    expect(checkout).toHaveBeenCalledWith(
      expect.objectContaining({ subscription_id: "sub_1", key: "rzp_test" }),
    );
    expect(api.verify).toHaveBeenCalledWith("s1", ok.payment);
    expect(poll).toHaveBeenCalledTimes(1);
  });

  it("success is never declared from the popup callback alone: a timed-out poll says confirmation is late", async () => {
    const poll = vi.fn().mockResolvedValue({ kind: "timeout" });
    renderWithIntl(
      <PremiumView
        plans={plans}
        api={makeApi()}
        checkout={vi.fn().mockResolvedValue(ok)}
        poll={poll}
      />,
    );
    await userEvent.click(within(screen.getByTestId("plan-monthly")).getByRole("button"));
    expect(await screen.findByText(/taking longer to confirm/)).toBeInTheDocument();
    expect(screen.queryByTestId("premium-active")).not.toBeInTheDocument();
  });

  it("a closed popup says so and allows another try with the same attempt key", async () => {
    const api = makeApi();
    const checkout = vi.fn().mockResolvedValue({ kind: "closed", failure: null });
    renderWithIntl(<PremiumView plans={plans} api={api} checkout={checkout} />);
    const btn = () => within(screen.getByTestId("plan-monthly")).getByRole("button");
    await userEvent.click(btn());
    expect(
      await screen.findByText(/Checkout was closed before payment/),
    ).toBeInTheDocument();
    await userEvent.click(btn());
    await waitFor(() => expect(api.subscribe).toHaveBeenCalledTimes(2));
    expect(api.subscribe.mock.calls[0]![1]).toBe(api.subscribe.mock.calls[1]![1]);
  });

  it("a failed attempt starts the next one with a new key", async () => {
    const api = makeApi({
      subscribe: vi
        .fn()
        .mockRejectedValueOnce(
          new IdentityApiError({
            status: 503,
            code: "SUBSCRIPTIONS_NOT_CONFIGURED",
            message: "x",
          }),
        )
        .mockResolvedValue(created),
    });
    renderWithIntl(
      <PremiumView
        plans={plans}
        api={api}
        checkout={vi.fn().mockResolvedValue({ kind: "closed", failure: "declined" })}
      />,
    );
    const btn = () => within(screen.getByTestId("plan-monthly")).getByRole("button");
    await userEvent.click(btn());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Subscriptions are not available",
    );
    await userEvent.click(btn());
    await screen.findByText(/did not go through: declined/);
    expect(api.subscribe.mock.calls[0]![1]).not.toBe(api.subscribe.mock.calls[1]![1]);
  });

  it("SUBSCRIPTION_EXISTS links to the account page", async () => {
    const api = makeApi({
      subscribe: vi
        .fn()
        .mockRejectedValue(
          new IdentityApiError({
            status: 409,
            code: "SUBSCRIPTION_EXISTS",
            message: "x",
          }),
        ),
    });
    renderWithIntl(<PremiumView plans={plans} api={api} checkout={vi.fn()} />);
    await userEvent.click(within(screen.getByTestId("plan-monthly")).getByRole("button"));
    const alert = await screen.findByRole("alert");
    expect(within(alert).getByRole("link")).toHaveAttribute(
      "href",
      "/account/subscription",
    );
  });

  it("an unverified phone shows verification and disables the plan buttons", () => {
    session.value = {
      status: "authenticated",
      me: { displayName: "A", email: null, phone: null, phoneVerified: false },
    };
    renderWithIntl(<PremiumView plans={plans} api={makeApi()} checkout={vi.fn()} />);
    expect(screen.getByTestId("phone-verification")).toBeInTheDocument();
    expect(within(screen.getByTestId("plan-monthly")).getByRole("button")).toBeDisabled();
  });

  it("an existing premium member sees that, and cannot start another subscription", async () => {
    const api = makeApi({
      me: vi.fn().mockResolvedValue({ premium: true, source: "subscription" }),
    });
    renderWithIntl(<PremiumView plans={plans} api={api} checkout={vi.fn()} />);
    expect(await screen.findByTestId("premium-active")).toHaveTextContent(
      "already have premium",
    );
    expect(within(screen.getByTestId("plan-monthly")).getByRole("button")).toBeDisabled();
  });

  it("asks the API for plans in the browser when the server had none", async () => {
    const api = makeApi();
    renderWithIntl(<PremiumView plans={[]} api={api} checkout={vi.fn()} />);
    expect(await screen.findByTestId("plan-monthly")).toBeInTheDocument();
    expect(api.plans).toHaveBeenCalled();
  });

  it("says plans are unavailable when there are none", async () => {
    const api = makeApi({ plans: vi.fn().mockResolvedValue([]) });
    renderWithIntl(<PremiumView plans={[]} api={api} checkout={vi.fn()} />);
    expect(screen.getByTestId("no-plans")).toBeInTheDocument();
  });
});

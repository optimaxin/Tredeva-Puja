import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import type { AdminChadawaRow } from "@/lib/temples/types";
import { renderWithIntl } from "@/test/intl";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/lib/session", () => ({
  useSession: () => ({
    roles: ["staff"],
    permissions: ["chadawa.manage", "temples.manage"],
  }),
}));

import { ChadawaAdmin } from "./chadawa-admin";

const row = (over: Partial<AdminChadawaRow> = {}): AdminChadawaRow => ({
  id: "c1",
  reference: "TC-ABC123",
  status: "paid",
  temple: { id: "t1", slug: "kashi", name: "Kashi Temple", nameHi: null },
  offering: { id: "o1", name: "Flowers", nameHi: null },
  offeringPaise: 25_100,
  feePaise: 1_500,
  totalPaise: 26_600,
  currency: "INR",
  sankalpNames: "Asha Rao",
  paidAt: "2026-12-01T05:00:00.000Z",
  createdAt: "2026-12-01T04:59:00.000Z",
  receipt: { available: true, number: "TR/1", url: "/me/offerings/c1/receipt" },
  userId: "u1",
  templeId: "t1",
  feeGstPaise: 229,
  provider: "razorpay",
  providerOrderId: "order_1",
  providerPaymentId: "pay_1",
  method: "upi",
  failureCode: null,
  transfer: {
    accountId: "acc_1",
    transferId: "trf_1",
    amountPaise: 25_100,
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
  receiptEmailedAt: null,
  ...over,
});

function setup(items: AdminChadawaRow[] = [row()]) {
  const api = {
    lookup: vi.fn().mockResolvedValue({ items: [{ id: "t1", name: "Kashi Temple" }] }),
    chadawa: {
      list: vi
        .fn()
        .mockResolvedValueOnce({ items, nextCursor: null })
        .mockResolvedValue({ items: [], nextCursor: null }),
      refund: vi.fn().mockResolvedValue(row({ status: "refunded" })),
      resendReceipt: vi.fn().mockResolvedValue({}),
    },
  };
  renderWithIntl(<ChadawaAdmin api={api as never} />);
  return api;
}

describe("ChadawaAdmin", () => {
  it("lists transactions with the offering and fee as separate lines, transfer status and receipt state", async () => {
    setup();
    const card = await screen.findByTestId("chadawa-c1");
    expect(within(card).getByText("TC-ABC123")).toBeInTheDocument();
    expect(card).toHaveTextContent("Offering");
    expect(card).toHaveTextContent("₹251");
    expect(card).toHaveTextContent("Convenience fee");
    expect(card).toHaveTextContent("₹15");
    expect(card).toHaveTextContent("₹266");
    expect(within(card).getByText("Transferred")).toBeInTheDocument();
    expect(screen.getByTestId("receipt-state-c1")).toHaveTextContent(
      "Receipt made, email not sent yet.",
    );
    expect(screen.getByRole("link", { name: "Fee and limits" })).toHaveAttribute(
      "href",
      "/admin/chadawa/config",
    );
  });

  it("refund needs a reason, then reverses and refunds and reloads", async () => {
    const user = userEvent.setup();
    const api = setup();
    await user.click(await screen.findByRole("button", { name: "Refund" }));
    const confirm = screen.getByRole("button", { name: "Refund and reverse" });
    expect(confirm).toBeDisabled();
    await user.type(
      screen.getByLabelText(/Reason for the refund/),
      "  Duplicate payment ",
    );
    await user.click(confirm);
    await waitFor(() =>
      expect(api.chadawa.refund).toHaveBeenCalledWith(
        "c1",
        "Duplicate payment",
        expect.any(String),
      ),
    );
    expect(await screen.findByText("TC-ABC123 refunded.")).toBeInTheDocument();
  });

  it("a failed reversal is shown and nothing is reported as refunded", async () => {
    const user = userEvent.setup();
    const api = setup();
    api.chadawa.refund.mockRejectedValue(
      new IdentityApiError({
        status: 502,
        code: "TRANSFER_REVERSAL_FAILED",
        message: "x",
      }),
    );
    await user.click(await screen.findByRole("button", { name: "Refund" }));
    await user.type(screen.getByLabelText(/Reason for the refund/), "Mistake");
    await user.click(screen.getByRole("button", { name: "Refund and reverse" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("no refund was issued");
    expect(screen.queryByText("TC-ABC123 refunded.")).toBeNull();
  });

  it("shows why a refund was not issued when the row says so", async () => {
    setup([
      row({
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
    expect(await screen.findByTestId("refund-error-c1")).toHaveTextContent(
      "reversal rejected by the provider",
    );
  });

  it("resends the receipt", async () => {
    const user = userEvent.setup();
    const api = setup();
    await user.click(await screen.findByRole("button", { name: "Resend receipt" }));
    await waitFor(() => expect(api.chadawa.resendReceipt).toHaveBeenCalledWith("c1"));
    expect(await screen.findByText(/Receipt for TC-ABC123 queued/)).toBeInTheDocument();
  });

  it("offers no refund for an already refunded row and filters by status through the API", async () => {
    const user = userEvent.setup();
    const api = setup([row({ status: "refunded" })]);
    await screen.findByTestId("chadawa-c1");
    expect(screen.queryByRole("button", { name: "Refund" })).toBeNull();
    await user.selectOptions(screen.getByLabelText("Status"), "paid");
    await waitFor(() =>
      expect(api.chadawa.list).toHaveBeenLastCalledWith({
        temple: undefined,
        status: "paid",
      }),
    );
    expect(await screen.findByTestId("chadawa-empty")).toBeInTheDocument();
  });
});

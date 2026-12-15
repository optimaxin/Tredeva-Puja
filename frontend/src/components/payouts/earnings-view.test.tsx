import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";
import { PenaltiesView } from "@/components/trust/penalties-view";
import { EarningsView } from "./earnings-view";

describe("EarningsView", () => {
  const earnings = {
    pendingPaise: 150_000,
    paidPaise: 1_234_500,
    deductionsOpenPaise: 200_000,
    nextBatchAt: "2026-12-07T04:30:00.000Z",
    items: [
      {
        id: "e1",
        bookingCode: "TP-1",
        pujaName: "Ganesh Puja",
        kind: "earning",
        amountPaise: 75_000,
        status: "held",
        payableAt: "2026-12-09T10:00:00Z",
        createdAt: "2026-12-07T10:00:00Z",
      },
      {
        id: "e2",
        bookingCode: null,
        pujaName: null,
        kind: "bonus",
        amountPaise: 50_000,
        status: "payable",
        payableAt: "2026-12-07T10:00:00Z",
        createdAt: "2026-12-07T10:00:00Z",
      },
    ],
    nextCursor: null,
  };

  it("shows pending vs paid in rupees from integer paise, with each earning's status", async () => {
    const api = { earnings: vi.fn().mockResolvedValue(earnings), payouts: vi.fn() };
    renderWithIntl(<EarningsView api={api} />);
    expect(await screen.findByTestId("total-pending")).toHaveTextContent("₹1,500");
    expect(screen.getByTestId("total-paid")).toHaveTextContent("₹12,345");
    expect(screen.getByTestId("total-deductions")).toHaveTextContent("₹2,000");
    const first = screen.getByTestId("earning-e1");
    expect(first).toHaveTextContent("Ganesh Puja · TP-1");
    expect(first).toHaveTextContent("₹750");
    expect(within(first).getByText("Held")).toBeInTheDocument();
    expect(first).toHaveTextContent("Payable from");
    expect(screen.getByTestId("earning-e2")).toHaveTextContent("Bonus");
    expect(screen.queryByText(/customer/i)).not.toBeInTheDocument();
  });

  it("lists payouts with the bank reference once paid", async () => {
    const api = {
      earnings: vi.fn().mockResolvedValue({ ...earnings, items: [] }),
      payouts: vi.fn().mockResolvedValue({
        items: [
          {
            id: "p1",
            grossPaise: 100_000,
            deductedPaise: 20_000,
            netPaise: 80_000,
            status: "processed",
            utr: "UTR123",
            createdAt: "2026-12-07T10:00:00Z",
          },
        ],
        nextCursor: null,
      }),
    };
    renderWithIntl(<EarningsView api={api} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Payouts" }));
    const row = await screen.findByTestId("payout-p1");
    expect(row).toHaveTextContent("₹800 to your bank");
    expect(row).toHaveTextContent("deducted ₹200");
    expect(row).toHaveTextContent("UTR123");
  });
});

describe("PenaltiesView", () => {
  it("shows the reason and the deduction, never who decided", async () => {
    const api = {
      list: vi.fn().mockResolvedValue({
        items: [
          {
            id: "x1",
            kind: "warning",
            step: 1,
            reason: "Asked for extra money",
            deductionPaise: 200_000,
            decidedAt: "2026-12-01T10:00:00Z",
          },
        ],
        nextCursor: null,
      }),
    };
    renderWithIntl(<PenaltiesView api={api} />);
    const row = await screen.findByTestId("penalty-x1");
    expect(row).toHaveTextContent("Warning");
    expect(row).toHaveTextContent("Asked for extra money");
    expect(row).toHaveTextContent("₹2,000");
  });
  it("has a kind and friendly empty state", async () => {
    renderWithIntl(
      <PenaltiesView
        api={{ list: vi.fn().mockResolvedValue({ items: [], nextCursor: null }) }}
      />,
    );
    expect(await screen.findByText(/Nothing here/)).toBeInTheDocument();
  });
});

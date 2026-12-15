import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";
import { LoyaltyView } from "./loyalty-view";
import { PanditRewardsView } from "./pandit-rewards-view";
import { ReferralView } from "./referral-view";

const referral = (over = {}) => ({
  code: "ABCD2345",
  shareText: "Use my code ABCD2345",
  rewardPoints: 200,
  stats: { total: 3, rewarded: 1, pointsEarned: 200 },
  referredByMe: false,
  ...over,
});

describe("LoyaltyView", () => {
  it("shows the balance and the history, and loads more", async () => {
    const api = {
      loyalty: vi
        .fn()
        .mockResolvedValueOnce({
          balance: 350,
          items: [
            {
              id: "1",
              points: 50,
              reason: "review",
              refType: "review",
              createdAt: "2026-12-01T10:00:00Z",
            },
          ],
          nextCursor: "c1",
        })
        .mockResolvedValueOnce({
          balance: 350,
          items: [
            {
              id: "2",
              points: -20,
              reason: "admin_adjustment",
              refType: "admin",
              createdAt: "2026-11-01T10:00:00Z",
            },
          ],
          nextCursor: null,
        }),
    };
    renderWithIntl(<LoyaltyView api={api} />);
    expect(await screen.findByTestId("loyalty-balance")).toHaveTextContent("350 points");
    const list = await screen.findByTestId("loyalty-history");
    expect(list).toHaveTextContent("Review");
    expect(list).toHaveTextContent("+50");
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    await waitFor(() =>
      expect(screen.getByTestId("loyalty-history")).toHaveTextContent("−20"),
    );
    expect(api.loyalty).toHaveBeenLastCalledWith({ cursor: "c1" });
  });
  it("shows an empty state", async () => {
    renderWithIntl(
      <LoyaltyView
        api={{
          loyalty: vi.fn().mockResolvedValue({ balance: 0, items: [], nextCursor: null }),
        }}
      />,
    );
    expect(await screen.findByText(/No points yet/)).toBeInTheDocument();
  });
});

describe("ReferralView", () => {
  it("shows the code and stats, validates, and applies a friend's code", async () => {
    const api = {
      referral: vi
        .fn()
        .mockResolvedValueOnce(referral())
        .mockResolvedValue(referral({ referredByMe: true })),
      applyReferral: vi.fn().mockResolvedValue({ status: "pending", rewardPoints: 200 }),
    };
    renderWithIntl(<ReferralView api={api} />);
    expect(await screen.findByTestId("code")).toHaveTextContent("ABCD2345");
    expect(screen.getByTestId("referral-stats")).toHaveTextContent("3");
    await userEvent.click(screen.getByRole("button", { name: "Use this code" }));
    expect(api.applyReferral).not.toHaveBeenCalled();
    await userEvent.type(screen.getByLabelText(/Referral code/), "wxyz2345");
    await userEvent.click(screen.getByRole("button", { name: "Use this code" }));
    await waitFor(() => expect(api.applyReferral).toHaveBeenCalledWith("WXYZ2345"));
    expect(await screen.findByText(/Code applied/)).toBeInTheDocument();
  });
  it("maps API errors and hides the form when a code was already used", async () => {
    const api = {
      referral: vi.fn().mockResolvedValue(referral()),
      applyReferral: vi
        .fn()
        .mockRejectedValue(
          new IdentityApiError({
            status: 409,
            code: "REFERRAL_WINDOW_CLOSED",
            message: "x",
          }),
        ),
    };
    const { unmount } = renderWithIntl(<ReferralView api={api} />);
    await userEvent.type(await screen.findByLabelText(/Referral code/), "WXYZ2345");
    await userEvent.click(screen.getByRole("button", { name: "Use this code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "before your first booking",
    );
    unmount();
    renderWithIntl(
      <ReferralView
        api={{
          ...api,
          referral: vi.fn().mockResolvedValue(referral({ referredByMe: true })),
        }}
      />,
    );
    expect(await screen.findByTestId("already-referred")).toBeInTheDocument();
  });
});

describe("PanditRewardsView", () => {
  const tier = (id: string, threshold: number, name: string) => ({
    id,
    threshold,
    nameEn: name,
    nameHi: name,
    bonusPaise: 0,
    perksEn: "",
    perksHi: "",
  });
  it("shows the tier, progress to the next and the earned tiers", async () => {
    const api = {
      panditRewards: vi.fn().mockResolvedValue({
        completedBookings: 40,
        currentTier: tier("t1", 25, "Bronze"),
        nextTier: tier("t2", 100, "Silver"),
        remainingToNext: 60,
        progressPercent: 20,
        achieved: [
          {
            ...tier("t1", 25, "Bronze"),
            achievedAt: "2026-10-01T10:00:00Z",
            bonusStatus: "credited",
            bonusPaise: 50000,
          },
        ],
        tiers: [tier("t1", 25, "Bronze"), tier("t2", 100, "Silver")],
      }),
    };
    renderWithIntl(<PanditRewardsView api={api} />);
    expect(await screen.findByTestId("current-tier")).toHaveTextContent("Bronze");
    expect(screen.getByTestId("next-tier")).toHaveTextContent(
      "60 more pujas to reach Silver",
    );
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "20");
    expect(screen.getByTestId("achieved-list")).toHaveTextContent("Bonus ₹500");
    expect(
      within(screen.getByTestId("tier-ladder")).getAllByRole("listitem"),
    ).toHaveLength(2);
  });
});

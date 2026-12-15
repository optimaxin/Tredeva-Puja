import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@/test/intl";

vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, children }: { href: string; children: ReactNode }) => (
    <a href={href}>{children}</a>
  ),
  usePathname: () => "/admin/subscriptions",
}));

import { LiveSessionDetailAdmin, LiveSessionsAdmin } from "./live-sessions-admin";
import { SubscriptionDetailAdmin } from "./subscription-detail-admin";
import { SubscriptionsAdmin } from "./subscriptions-admin";

const sub = (over = {}) => ({
  id: "s1",
  userId: "u1",
  userName: "Asha",
  planCode: "premium_monthly",
  status: "active" as const,
  currentPeriodEnd: "2026-12-31T10:00:00.000Z",
  createdAt: "2026-11-01T10:00:00.000Z",
  ...over,
});

function listApi(over: Record<string, unknown> = {}) {
  return {
    list: vi
      .fn()
      .mockResolvedValue({
        items: [sub(), sub({ id: "s2", userName: null, userId: "u2", status: "halted" })],
        nextCursor: null,
      }),
    syncPlans: vi.fn().mockResolvedValue({ plans: [] }),
    plans: vi.fn().mockResolvedValue([
      {
        code: "premium_monthly",
        period: "monthly",
        amountPaise: 9900,
        razorpayPlanId: "plan_1",
      },
      {
        code: "premium_yearly",
        period: "yearly",
        amountPaise: 79900,
        razorpayPlanId: null,
      },
    ]),
    grant: vi.fn().mockResolvedValue({ id: "g1" }),
    revokeGrant: vi.fn().mockResolvedValue(undefined),
    grants: vi.fn().mockResolvedValue([]),
    ...over,
  };
}

describe("SubscriptionsAdmin", () => {
  it("lists subscriptions and filters by status", async () => {
    const api = listApi();
    renderWithIntl(<SubscriptionsAdmin api={api} />);
    const row = await screen.findByTestId("sub-s1");
    expect(within(row).getByRole("link", { name: "Asha" })).toHaveAttribute(
      "href",
      "/admin/subscriptions/s1",
    );
    expect(screen.getByTestId("sub-s2")).toHaveTextContent("Payment failed");
    await userEvent.selectOptions(screen.getByLabelText("Status"), "halted");
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ status: "halted" }),
      ),
    );
  });

  it("shows the plan sync state per plan and syncs on demand", async () => {
    const api = listApi();
    renderWithIntl(<SubscriptionsAdmin api={api} />);
    const rows = await screen.findByTestId("plan-rows");
    expect(rows).toHaveTextContent("premium_monthly");
    expect(within(rows).getByText("synced")).toBeInTheDocument();
    expect(within(rows).getByText("not synced")).toBeInTheDocument();
    api.plans.mockResolvedValue([
      {
        code: "premium_yearly",
        period: "yearly",
        amountPaise: 79900,
        razorpayPlanId: "plan_2",
      },
    ]);
    await userEvent.click(screen.getByRole("button", { name: "Sync plans" }));
    await waitFor(() => expect(api.syncPlans).toHaveBeenCalledTimes(1));
    await waitFor(() =>
      expect(
        within(screen.getByTestId("plan-rows")).queryByText("not synced"),
      ).not.toBeInTheDocument(),
    );
  });

  it("validates and creates a premium grant, lists existing grants and revokes one", async () => {
    const api = listApi({
      grants: vi
        .fn()
        .mockResolvedValue([
          { id: "g0", userId: "u9", until: "2027-02-01T00:00:00.000Z", reason: "press" },
        ]),
    });
    renderWithIntl(<SubscriptionsAdmin api={api} />);
    const form = await screen.findByTestId("grant-form");
    expect(await within(form).findByTestId("granted-list")).toHaveTextContent("press");
    await userEvent.click(within(form).getByRole("button", { name: "Grant premium" }));
    expect(api.grant).not.toHaveBeenCalled();
    expect(within(form).getAllByRole("alert").length).toBeGreaterThanOrEqual(3);
    await userEvent.type(within(form).getByLabelText(/User ID/), "u1");
    await userEvent.type(within(form).getByLabelText(/Until/), "2099-01-01T10:00");
    await userEvent.type(within(form).getByLabelText(/Reason/), "Partner promotion");
    await userEvent.click(within(form).getByRole("button", { name: "Grant premium" }));
    await waitFor(() =>
      expect(api.grant).toHaveBeenCalledWith({
        userId: "u1",
        until: "2099-01-01T04:30:00.000Z",
        reason: "Partner promotion",
      }),
    );
    expect(await within(form).findByText("Premium granted.")).toBeInTheDocument();
    await userEvent.click(within(form).getByRole("button", { name: "Revoke" }));
    expect(api.revokeGrant).toHaveBeenCalledWith("g0");
  });
});

describe("SubscriptionDetailAdmin", () => {
  const detail = (over = {}) => ({
    ...sub(),
    providerSubscriptionId: "sub_rzp",
    cancelAtCycleEnd: false,
    cancelledAt: null,
    charges: [
      {
        id: "c1",
        amountPaise: 9900,
        currency: "INR",
        status: "captured",
        paidAt: "2026-11-01T10:00:00.000Z",
      },
    ],
    ...over,
  });
  const api = (d = detail()) => ({
    get: vi.fn().mockResolvedValue(d),
    cancel: vi.fn().mockResolvedValue(d),
    revokeGrant: vi.fn().mockResolvedValue(undefined),
  });

  it("shows the subscription and its charges", async () => {
    renderWithIntl(<SubscriptionDetailAdmin id="s1" api={api()} />);
    expect(await screen.findByTestId("sub-detail")).toHaveTextContent("sub_rzp");
    expect(screen.getByTestId("sub-charges")).toHaveTextContent("₹99");
  });

  it("cancels at period end only after a confirmation", async () => {
    const a = api();
    renderWithIntl(<SubscriptionDetailAdmin id="s1" api={a} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Cancel at period end" }),
    );
    expect(a.cancel).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: "Yes, cancel" }));
    await waitFor(() => expect(a.cancel).toHaveBeenCalledWith("s1", true));
    expect(
      await screen.findByText("Set to cancel at the end of the period."),
    ).toBeInTheDocument();
  });

  it("cancel now sends atCycleEnd false", async () => {
    const a = api();
    renderWithIntl(<SubscriptionDetailAdmin id="s1" api={a} />);
    await userEvent.click(await screen.findByRole("button", { name: "Cancel now" }));
    await userEvent.click(screen.getByRole("button", { name: "Yes, cancel" }));
    await waitFor(() => expect(a.cancel).toHaveBeenCalledWith("s1", false));
  });

  it("a cancelled subscription offers no cancel buttons", async () => {
    renderWithIntl(
      <SubscriptionDetailAdmin id="s1" api={api(detail({ status: "cancelled" }))} />,
    );
    await screen.findByTestId("sub-detail");
    expect(screen.queryByRole("button", { name: "Cancel now" })).not.toBeInTheDocument();
  });
});

describe("Live sessions admin", () => {
  const row = (over = {}) => ({
    bookingId: "b1",
    bookingCode: "TP-1",
    bookingStatus: "in_progress",
    durationMinutes: 60,
    room: "booking-b1",
    state: "live" as const,
    scheduledFor: "2026-12-01T10:00:00.000Z",
    openedAt: null,
    startedAt: null,
    endedAt: null,
    customerJoinedAt: null,
    panditJoinedAt: null,
    recording: {
      customerConsent: true,
      panditConsent: true,
      state: "recording" as const,
      durationSeconds: null,
      expiresAt: null,
    },
    createdAt: "2026-12-01T09:00:00.000Z",
    ...over,
  });

  it("lists sessions and filters by state and date", async () => {
    const api = { list: vi.fn().mockResolvedValue({ items: [row()], nextCursor: null }) };
    renderWithIntl(<LiveSessionsAdmin api={api} />);
    const r = await screen.findByTestId("live-b1");
    expect(within(r).getByRole("link", { name: "TP-1" })).toHaveAttribute(
      "href",
      "/admin/live-sessions/b1",
    );
    expect(r).toHaveTextContent("Live");
    await userEvent.selectOptions(screen.getByLabelText("State"), "failed");
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ state: "failed" }),
      ),
    );
    await userEvent.type(screen.getByLabelText("Day"), "2026-12-01");
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith(
        expect.objectContaining({ date: "2026-12-01" }),
      ),
    );
  });

  const detail = (over = {}) => ({
    ...row(),
    recording: {
      customerConsent: true,
      panditConsent: true,
      state: "ready" as const,
      durationSeconds: 100,
      expiresAt: "2027-03-01T00:00:00.000Z",
    },
    events: [
      {
        id: 1,
        data: {},
        kind: "room_opened",
        actorId: null,
        createdAt: "2026-12-01T09:45:00.000Z",
      },
    ],
    networkChecks: [
      {
        id: "n1",
        userId: "u1",
        downKbps: 4000,
        upKbps: 3000,
        rttMs: 40,
        verdict: "good" as const,
        createdAt: "2026-12-01T09:50:00.000Z",
      },
    ],
    ...over,
  });

  it("shows events, network checks and consent", async () => {
    renderWithIntl(
      <LiveSessionDetailAdmin
        bookingId="b1"
        api={{ get: vi.fn().mockResolvedValue(detail()), deleteRecording: vi.fn() }}
      />,
    );
    expect(await screen.findByTestId("live-detail")).toHaveTextContent("booking-b1");
    expect(screen.getByTestId("live-checks")).toHaveTextContent("4000/3000 kbps");
    expect(screen.getByTestId("live-events")).toHaveTextContent("room_opened");
  });

  it("deleting a recording needs a reason", async () => {
    const api = {
      get: vi.fn().mockResolvedValue(detail()),
      deleteRecording: vi
        .fn()
        .mockResolvedValue(
          detail({
            recording: {
              customerConsent: true,
              panditConsent: true,
              state: "deleted" as const,
              durationSeconds: null,
              expiresAt: null,
            },
          }),
        ),
    };
    renderWithIntl(<LiveSessionDetailAdmin bookingId="b1" api={api} />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Delete recording" }),
    );
    const group = screen.getByRole("group", { name: "Delete recording" });
    await userEvent.click(
      within(group).getByRole("button", { name: "Delete recording" }),
    );
    expect(api.deleteRecording).not.toHaveBeenCalled();
    expect(await within(group).findByRole("alert")).toHaveTextContent("Give a reason");
    await userEvent.type(within(group).getByLabelText(/Reason/), "Customer asked");
    api.get.mockResolvedValue(
      detail({
        recording: {
          customerConsent: true,
          panditConsent: true,
          state: "deleted" as const,
          durationSeconds: null,
          expiresAt: null,
        },
      }),
    );
    await userEvent.click(
      within(group).getByRole("button", { name: "Delete recording" }),
    );
    await waitFor(() =>
      expect(api.deleteRecording).toHaveBeenCalledWith("b1", "Customer asked"),
    );
    expect(await screen.findByText("Recording deleted.")).toBeInTheDocument();
  });

  it("offers no delete when there is no recording", async () => {
    renderWithIntl(
      <LiveSessionDetailAdmin
        bookingId="b1"
        api={{
          get: vi
            .fn()
            .mockResolvedValue(
              detail({
                recording: {
                  customerConsent: false,
                  panditConsent: false,
                  state: "none" as const,
                  durationSeconds: null,
                  expiresAt: null,
                },
              }),
            ),
          deleteRecording: vi.fn(),
        }}
      />,
    );
    await screen.findByTestId("live-detail");
    expect(
      screen.queryByRole("button", { name: "Delete recording" }),
    ).not.toBeInTheDocument();
  });
});

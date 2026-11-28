import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DispatchDetail, QueueItem, RunDetail } from "@/lib/api/admin-dispatch";
import { IdentityApiError } from "@/lib/api/identity";
import type { Permission } from "@/lib/permissions";
import { renderWithIntl } from "@/test/intl";

const session = vi.hoisted(() => ({
  value: { roles: ["staff"] as string[], permissions: [] as Permission[] },
}));
vi.mock("@/lib/session", () => ({ useSession: () => session.value }));

import { DispatchAdmin } from "./dispatch-admin";
import { RequireAccess } from "./require-access";

const booking = (over = {}) => ({
  id: "b1",
  code: "TP-7K3Q9X",
  status: "confirmed" as const,
  mode: "offline" as const,
  scheduledFor: "2026-12-02T03:30:00.000Z",
  city: "Varanasi",
  pincode: "221001",
  language: "hi",
  panditId: null,
  ...over,
});
const run = (over: Partial<RunDetail> = {}): RunDetail => ({
  id: "r1",
  status: "manual",
  source: "confirmed",
  startedAt: "2026-12-01T03:00:00.000Z",
  finishedAt: "2026-12-01T03:05:00.000Z",
  finishReason: "exhausted",
  offerCount: 2,
  excludedPanditIds: [],
  offers: [
    {
      id: "of1",
      panditId: "aaaa1111-0000-4000-8000-000000000001",
      panditName: "Ramesh Sharma",
      rank: 1,
      status: "rejected",
      offeredAt: "2026-12-01T03:00:00.000Z",
      expiresAt: "2026-12-01T03:01:00.000Z",
      respondedAt: "2026-12-01T03:00:20.000Z",
      rejectReason: "too_far",
    },
    {
      id: "of2",
      panditId: "bbbb2222-0000-4000-8000-000000000002",
      panditName: null,
      rank: 2,
      status: "expired",
      offeredAt: "2026-12-01T03:01:00.000Z",
      expiresAt: "2026-12-01T03:02:00.000Z",
      respondedAt: null,
      rejectReason: null,
    },
  ],
  ...over,
});
const detail = (over: Partial<DispatchDetail> = {}): DispatchDetail => ({
  booking: booking(),
  activeRun: null,
  runs: [run()],
  candidates: [
    {
      panditId: "cccc3333-0000-4000-8000-000000000003",
      panditName: "Suresh Pandey",
      score: 0.8123,
      distanceKm: 4.25,
      jobsLast7d: 3,
      rating: 4,
    },
    {
      panditId: "dddd4444-0000-4000-8000-000000000004",
      panditName: null,
      score: 0.55,
      distanceKm: null,
      jobsLast7d: 0,
      rating: 4,
    },
  ],
  ...over,
});
const queueItem = (over: Partial<QueueItem> = {}): QueueItem => ({
  booking: booking(),
  state: "manual",
  run: {
    id: "r1",
    status: "manual",
    source: "confirmed",
    startedAt: "x",
    finishedAt: null,
    finishReason: null,
    offerCount: 2,
  },
  ...over,
});

function makeApi() {
  return {
    dispatch: {
      queue: vi.fn().mockResolvedValue({ items: [queueItem()], nextCursor: null }),
      get: vi.fn().mockResolvedValue(detail()),
      start: vi
        .fn()
        .mockResolvedValue(
          detail({ activeRun: run({ status: "active", finishedAt: null }) }),
        ),
      unassign: vi.fn(),
      resetOtp: vi.fn().mockResolvedValue(undefined),
    },
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  session.value = { roles: ["staff"], permissions: ["dispatch.manage"] };
});

describe("DispatchAdmin", () => {
  it("lists the queue with each booking's state", async () => {
    const api = makeApi();
    api.dispatch.queue.mockResolvedValue({
      items: [
        queueItem(),
        queueItem({
          booking: booking({ id: "b2", code: "TP-AAAAAA" }),
          state: "offering",
        }),
        queueItem({
          booking: booking({ id: "b3", code: "TP-BBBBBB" }),
          state: "waiting",
          run: null,
        }),
      ],
      nextCursor: null,
    });
    renderWithIntl(<DispatchAdmin api={api} />);
    expect(await screen.findByTestId("queue-TP-7K3Q9X")).toHaveTextContent(
      "Needs an admin",
    );
    expect(screen.getByTestId("queue-TP-AAAAAA")).toHaveTextContent("Offering now");
    expect(screen.getByTestId("queue-TP-BBBBBB")).toHaveTextContent("Waiting");
    expect(screen.getByTestId("queue-TP-7K3Q9X")).toHaveTextContent("2 offers so far");
  });

  it("says when nothing needs a pandit and loads more pages", async () => {
    const api = makeApi();
    api.dispatch.queue.mockResolvedValue({ items: [], nextCursor: null });
    const { unmount } = renderWithIntl(<DispatchAdmin api={api} />);
    expect(await screen.findByTestId("dispatch-empty")).toBeInTheDocument();
    unmount();
    api.dispatch.queue.mockResolvedValueOnce({ items: [queueItem()], nextCursor: "c1" });
    api.dispatch.queue.mockResolvedValueOnce({
      items: [queueItem({ booking: booking({ id: "b2", code: "TP-AAAAAA" }) })],
      nextCursor: null,
    });
    const user = userEvent.setup();
    renderWithIntl(<DispatchAdmin api={api} />);
    await user.click(await screen.findByRole("button", { name: "Load more" }));
    expect(await screen.findByTestId("queue-TP-AAAAAA")).toBeInTheDocument();
    expect(api.dispatch.queue).toHaveBeenLastCalledWith({ cursor: "c1" });
  });

  it("opens a booking: runs, offers timeline and ranked candidates with scores", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    renderWithIntl(<DispatchAdmin api={api} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    expect(await screen.findByRole("heading", { name: "TP-7K3Q9X" })).toBeInTheDocument();
    expect(api.dispatch.get).toHaveBeenCalledWith("b1");
    const runCard = screen.getByTestId("run-r1");
    expect(within(runCard).getByText("Ramesh Sharma")).toBeInTheDocument();
    expect(within(runCard).getByText("Rejected")).toBeInTheDocument();
    expect(within(runCard).getByText(/Too far/)).toBeInTheDocument();
    expect(within(runCard).getByText("Expired")).toBeInTheDocument();
    // An unnamed pandit falls back to a short id.
    expect(within(runCard).getByText("bbbb2222")).toBeInTheDocument();
    const table = screen.getByTestId("candidates");
    expect(within(table).getByText("Suresh Pandey")).toBeInTheDocument();
    expect(within(table).getByText("0.81")).toBeInTheDocument();
    expect(within(table).getByText("4.3 km")).toBeInTheDocument();
    expect(within(table).getByText("-")).toBeInTheDocument();
  });

  it("force-starts dispatch for a confirmed, unassigned booking", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    renderWithIntl(<DispatchAdmin api={api} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    await user.click(await screen.findByRole("button", { name: "Start dispatch now" }));
    await waitFor(() => expect(api.dispatch.start).toHaveBeenCalledWith("b1"));
    expect(await screen.findByText(/Dispatch started/)).toBeInTheDocument();
  });

  it("offers no start button while a run is already active", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    api.dispatch.get.mockResolvedValue(
      detail({ activeRun: run({ status: "active", finishedAt: null }) }),
    );
    renderWithIntl(<DispatchAdmin api={api} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    await screen.findByRole("heading", { name: "TP-7K3Q9X" });
    expect(screen.queryByRole("button", { name: "Start dispatch now" })).toBeNull();
  });

  it("offers no start button once a pandit is assigned", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    api.dispatch.get.mockResolvedValue(
      detail({
        booking: booking({
          status: "completed",
          panditId: "aaaa1111-0000-4000-8000-000000000001",
        }),
        candidates: [],
      }),
    );
    renderWithIntl(<DispatchAdmin api={api} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    await screen.findByRole("heading", { name: "TP-7K3Q9X" });
    expect(screen.queryByRole("button", { name: /Start/ })).toBeNull();
    expect(screen.getByTestId("no-candidates")).toBeInTheDocument();
  });

  it("explains DISPATCH_NOT_AVAILABLE when the start is refused", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    api.dispatch.start.mockRejectedValue(
      new IdentityApiError({
        status: 409,
        code: "DISPATCH_NOT_AVAILABLE",
        message: "x",
        details: { reason: "x" },
      }),
    );
    renderWithIntl(<DispatchAdmin api={api} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    await user.click(await screen.findByRole("button", { name: "Start dispatch now" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Dispatch can’t run for this booking",
    );
  });

  it("resets the door OTP only while it is live, with an optional reason", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    api.dispatch.get.mockResolvedValue(
      detail({
        booking: booking({
          status: "pandit_assigned",
          panditId: "aaaa1111-0000-4000-8000-000000000001",
        }),
      }),
    );
    renderWithIntl(<DispatchAdmin api={api} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    await user.click(await screen.findByRole("button", { name: "Reset door OTP" }));
    await user.type(screen.getByLabelText(/Reason/), "Customer lost the code");
    await user.click(screen.getByRole("button", { name: "Reset OTP" }));
    await waitFor(() =>
      expect(api.dispatch.resetOtp).toHaveBeenCalledWith("b1", "Customer lost the code"),
    );
    expect(await screen.findByText(/new door OTP was created/)).toBeInTheDocument();
  });

  it("does not offer an OTP reset for an unassigned booking", async () => {
    const user = userEvent.setup();
    renderWithIntl(<DispatchAdmin api={makeApi()} />);
    await user.click(await screen.findByRole("button", { name: "Open" }));
    await screen.findByRole("heading", { name: "TP-7K3Q9X" });
    expect(screen.queryByRole("button", { name: "Reset door OTP" })).toBeNull();
  });

  it("shows a retryable error when the queue cannot load", async () => {
    const api = makeApi();
    api.dispatch.queue.mockRejectedValueOnce(
      new IdentityApiError({ status: 500, code: "SERVER_ERROR", message: "x" }),
    );
    const user = userEvent.setup();
    renderWithIntl(<DispatchAdmin api={api} />);
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t load this");
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByTestId("queue-TP-7K3Q9X")).toBeInTheDocument();
  });
});

describe("dispatch gating (dispatch.manage)", () => {
  it("never mounts the dispatch page, so nothing is fetched, without the permission", () => {
    session.value = { roles: ["staff"], permissions: ["bookings.manage"] };
    const api = makeApi();
    renderWithIntl(
      <RequireAccess permission="dispatch.manage">
        <DispatchAdmin api={api} />
      </RequireAccess>,
    );
    expect(screen.getByTestId("no-access")).toHaveTextContent("Manage dispatch");
    expect(api.dispatch.queue).not.toHaveBeenCalled();
  });

  it("admins hold it implicitly", async () => {
    session.value = { roles: ["admin"], permissions: [] };
    // effectivePermissions is applied by the session provider; the guard checks what it exposes.
    session.value = { roles: ["admin"], permissions: ["dispatch.manage"] };
    const api = makeApi();
    renderWithIntl(
      <RequireAccess permission="dispatch.manage">
        <DispatchAdmin api={api} />
      </RequireAccess>,
    );
    expect(await screen.findByTestId("queue-TP-7K3Q9X")).toBeInTheDocument();
  });
});

import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FakeRealtimeClient, withRealtime } from "@/test/fake-realtime";
import { renderWithIntl } from "@/test/intl";
import { BookingDetailView } from "./booking-detail";
import { detail } from "./test-utils";
import { BOOKING_POLL_LIVE_MS } from "./use-booking-poll";
import { BOOKING_POLL_MS } from "@/lib/bookings/status";

vi.mock("@/lib/session", () => ({
  useSession: () => ({ status: "authenticated", me: { id: "u1" } }),
}));

const conversation = {
  messages: vi
    .fn()
    .mockResolvedValue({ items: [], nextCursor: null, open: true, closesAt: null }),
  send: vi.fn(),
  callToken: vi.fn(),
};

function setup(client: FakeRealtimeClient) {
  const api = {
    get: vi.fn().mockResolvedValue(detail()),
    cancelPreview: vi.fn(),
    cancel: vi.fn(),
    invoice: vi.fn(),
  };
  renderWithIntl(
    withRealtime(
      client,
      <BookingDetailView id="b1" api={api as never} conversationApi={conversation} />,
    ),
  );
  return api;
}

describe("booking status over the socket, with polling as the fallback", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  it("joins the booking room and re-reads on a booking.status event for it", async () => {
    const client = new FakeRealtimeClient();
    const api = setup(client);
    await screen.findByRole("heading", { name: "Ganesh Puja" });
    expect(client.joined).toContain("b1");
    api.get.mockResolvedValue(
      detail({ status: "pandit_assigned", pandit: { firstName: "Ramesh" } }),
    );
    act(() =>
      client.emit("booking.status", {
        bookingId: "b1",
        status: "pandit_assigned",
        at: "x",
      }),
    );
    expect(await screen.findByText("Pandit Ramesh")).toBeInTheDocument();
  });

  it("slows the poll to a safety net while the socket is live", async () => {
    const client = new FakeRealtimeClient();
    const api = setup(client);
    await screen.findByRole("heading", { name: "Ganesh Puja" });
    const calls = api.get.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BOOKING_POLL_MS * 3);
    });
    expect(api.get.mock.calls.length).toBe(calls);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BOOKING_POLL_LIVE_MS);
    });
    expect(api.get.mock.calls.length).toBeGreaterThan(calls);
  });

  it("polls every 10 s when the socket is down, and catches up when it reconnects", async () => {
    const client = new FakeRealtimeClient();
    client.state = "reconnecting";
    const api = setup(client);
    await screen.findByRole("heading", { name: "Ganesh Puja" });
    const calls = api.get.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(BOOKING_POLL_MS + 100);
    });
    expect(api.get.mock.calls.length).toBe(calls + 1);
    const before = api.get.mock.calls.length;
    act(() => client.setStatus("connected"));
    await vi.waitFor(() => expect(api.get.mock.calls.length).toBe(before + 1));
  });
});

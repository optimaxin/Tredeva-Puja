import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { BookingStatus } from "@/lib/api/bookings";
import { FakeRealtimeClient, withRealtime } from "@/test/fake-realtime";
import { renderWithIntl } from "@/test/intl";
import { DoorOtpCard, DOOR_OTP_STATUSES, showDoorOtp } from "./door-otp-card";
import { showTracking, TrackingPanel } from "./tracking-panel";

vi.mock("@/lib/session", () => ({
  useSession: () => ({ status: "authenticated", me: { id: "u1" } }),
}));

describe("door OTP card", () => {
  it("shows only in the three pre-start states, and only with a code", () => {
    const all: BookingStatus[] = [
      "created",
      "payment_pending",
      "confirmed",
      "pandit_assigned",
      "pandit_en_route",
      "pandit_arrived",
      "in_progress",
      "completed",
      "reviewed",
      "cancelled",
      "refunded",
      "failed",
    ];
    const shown = all.filter((s) => showDoorOtp(s, "4821"));
    expect(shown).toEqual(["pandit_assigned", "pandit_en_route", "pandit_arrived"]);
    expect([...DOOR_OTP_STATUSES]).toEqual(shown);
    expect(showDoorOtp("pandit_assigned", null)).toBe(false);
    expect(showDoorOtp("pandit_assigned", "")).toBe(false);
    expect(showDoorOtp("in_progress", "4821")).toBe(false);
  });

  it("shows the code with guidance and an accessible reading", () => {
    renderWithIntl(<DoorOtpCard otp="4821" />);
    expect(screen.getByText("4821")).toBeInTheDocument();
    expect(screen.getByLabelText("Door code: 4 8 2 1")).toBeInTheDocument();
    expect(screen.getByText(/Never send it in a message/)).toBeInTheDocument();
  });
});

describe("tracking panel", () => {
  const NOW = new Date("2026-12-01T03:00:00.000Z");
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());
  const ago = (s: number) => new Date(NOW.getTime() - s * 1000).toISOString();

  it("is for en route and arrived bookings that have tracking", () => {
    expect(
      showTracking("pandit_en_route", {
        enabled: true,
        lastPoint: null,
        etaMinutes: null,
      }),
    ).toBe(true);
    expect(
      showTracking("pandit_arrived", {
        enabled: true,
        lastPoint: null,
        etaMinutes: null,
      }),
    ).toBe(true);
    expect(
      showTracking("pandit_assigned", {
        enabled: true,
        lastPoint: null,
        etaMinutes: null,
      }),
    ).toBe(false);
    expect(showTracking("pandit_en_route", null)).toBe(false);
  });

  it("shows the ETA, the age of the last point and no coordinates", () => {
    renderWithIntl(
      <TrackingPanel
        bookingId="b1"
        status="pandit_en_route"
        tracking={{
          enabled: true,
          lastPoint: { lat: 25.31, lng: 82.97, ts: ago(20) },
          etaMinutes: 12,
        }}
      />,
    );
    expect(screen.getByText("About 12 minutes away")).toBeInTheDocument();
    expect(screen.getByTestId("tracking-age")).toHaveTextContent(
      "Updated 20 seconds ago",
    );
    expect(screen.queryByTestId("tracking-stale")).toBeNull();
    expect(document.body.textContent).not.toContain("25.31");
  });

  it("waits for the first point", () => {
    renderWithIntl(
      <TrackingPanel
        bookingId="b1"
        status="pandit_en_route"
        tracking={{ enabled: true, lastPoint: null, etaMinutes: null }}
      />,
    );
    expect(screen.getByText(/Waiting for the first location/)).toBeInTheDocument();
  });

  it("shows a stale notice when the last point is older than 90 seconds", () => {
    renderWithIntl(
      <TrackingPanel
        bookingId="b1"
        status="pandit_en_route"
        tracking={{
          enabled: true,
          lastPoint: { lat: 1, lng: 2, ts: ago(150) },
          etaMinutes: 8,
        }}
      />,
    );
    expect(screen.getByTestId("tracking-stale")).toHaveTextContent(/weak signal/);
    expect(screen.getByTestId("tracking-age")).toHaveTextContent("Updated 2 minutes ago");
  });

  it("updates live from location, ETA and stale events, then clears stale on a new point", () => {
    const client = new FakeRealtimeClient();
    renderWithIntl(
      withRealtime(
        client,
        <TrackingPanel
          bookingId="b1"
          status="pandit_en_route"
          tracking={{ enabled: true, lastPoint: null, etaMinutes: null }}
        />,
      ),
    );
    act(() => {
      client.emit("tracking.location", { bookingId: "b1", lat: 1, lng: 2, ts: ago(5) });
      client.emit("tracking.eta", {
        bookingId: "b1",
        etaMinutes: 7,
        distanceKm: 2.46,
        source: "haversine",
      });
    });
    expect(screen.getByText("About 7 minutes away")).toBeInTheDocument();
    expect(screen.getByText("2.5 km away")).toBeInTheDocument();
    act(() => client.emit("tracking.stale", { bookingId: "b1" }));
    expect(screen.getByTestId("tracking-stale")).toBeInTheDocument();
    act(() =>
      client.emit("tracking.location", { bookingId: "b1", lat: 1, lng: 2, ts: ago(1) }),
    );
    expect(screen.queryByTestId("tracking-stale")).toBeNull();
    act(() =>
      client.emit("tracking.location", {
        bookingId: "other",
        lat: 9,
        lng: 9,
        ts: ago(0),
      }),
    );
    expect(screen.getByTestId("tracking-age")).toHaveTextContent("Updated 1 second ago");
  });

  it("says the pandit has arrived", () => {
    renderWithIntl(
      <TrackingPanel
        bookingId="b1"
        status="pandit_arrived"
        tracking={{ enabled: false, lastPoint: null, etaMinutes: null }}
      />,
    );
    expect(screen.getByText("Your pandit has arrived.")).toBeInTheDocument();
  });
});

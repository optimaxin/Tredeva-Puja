import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RealtimeError } from "@/lib/realtime/client";
import { FakeRealtimeClient, withRealtime } from "@/test/fake-realtime";
import { renderWithIntl } from "@/test/intl";
import { TrackingSender } from "./tracking-sender";
import { PING_INTERVAL_MS } from "./use-tracking-sender";

vi.mock("@/lib/session", () => ({
  useSession: () => ({ status: "authenticated", me: { id: "u1" } }),
}));

type Success = (p: GeolocationPosition) => void;
type Failure = (e: GeolocationPositionError) => void;

function mockGeolocation() {
  let success: Success = () => undefined;
  let failure: Failure = () => undefined;
  const geo = {
    watchPosition: vi.fn((s: Success, f: Failure) => {
      success = s;
      failure = f;
      return 7;
    }),
    clearWatch: vi.fn(),
  };
  Object.defineProperty(navigator, "geolocation", { configurable: true, value: geo });
  const fix = (lat: number, lng: number, accuracy = 12) =>
    act(() =>
      success({
        coords: { latitude: lat, longitude: lng, accuracy },
        timestamp: Date.now(),
      } as GeolocationPosition),
    );
  const fail = (code: number) =>
    act(() => failure({ code, message: "x" } as GeolocationPositionError));
  return { geo, fix, fail };
}

function mockWakeLock() {
  const sentinel = {
    released: false,
    release: vi.fn(async () => {
      sentinel.released = true;
    }),
    addEventListener: vi.fn(),
  };
  const request = vi.fn(async () => sentinel);
  Object.defineProperty(navigator, "wakeLock", {
    configurable: true,
    value: { request },
  });
  return { request, sentinel };
}

const tick = (ms: number) =>
  act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

describe("TrackingSender", () => {
  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: false });
    vi.setSystemTime(new Date("2026-12-01T03:00:00.000Z"));
  });
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, "wakeLock");
  });

  const render = (client: FakeRealtimeClient, active = true) =>
    renderWithIntl(
      withRealtime(client, <TrackingSender bookingId="b1" active={active} />),
    );

  it("sends a ping about every 5 seconds with the latest fix", async () => {
    const { fix } = mockGeolocation();
    const client = new FakeRealtimeClient();
    render(client);
    await tick(0);
    expect(screen.getByTestId("tracking-sender-state")).toHaveAttribute(
      "data-state",
      "starting",
    );
    await tick(PING_INTERVAL_MS);
    expect(client.sendPing).not.toHaveBeenCalled(); // no fix yet
    fix(25.31, 82.97, 12.4);
    await tick(PING_INTERVAL_MS);
    expect(client.sendPing).toHaveBeenCalledTimes(1);
    expect(client.sendPing).toHaveBeenLastCalledWith({
      bookingId: "b1",
      lat: 25.31,
      lng: 82.97,
      accuracy: 12,
      ts: Date.now(),
    });
    fix(25.32, 82.98);
    await tick(PING_INTERVAL_MS);
    expect(client.sendPing).toHaveBeenCalledTimes(2);
    expect(client.sendPing.mock.lastCall?.[0]).toMatchObject({ lat: 25.32, lng: 82.98 });
    expect(screen.getByTestId("tracking-sender-state")).toHaveAttribute(
      "data-state",
      "sending",
    );
  });

  it("does nothing while inactive: no watcher, no pings, nothing on screen", async () => {
    const { geo } = mockGeolocation();
    const client = new FakeRealtimeClient();
    const { container } = render(client, false);
    await tick(PING_INTERVAL_MS * 3);
    expect(geo.watchPosition).not.toHaveBeenCalled();
    expect(client.sendPing).not.toHaveBeenCalled();
    expect(container.querySelector("[data-testid=tracking-sender]")).toBeNull();
  });

  it("stops the watcher, the timer and the wake lock when it becomes inactive or unmounts", async () => {
    const { geo, fix } = mockGeolocation();
    const { sentinel } = mockWakeLock();
    const client = new FakeRealtimeClient();
    const { rerender, unmount } = render(client);
    await tick(0);
    fix(1, 2);
    await tick(PING_INTERVAL_MS);
    expect(client.sendPing).toHaveBeenCalledTimes(1);
    rerender(withRealtime(client, <TrackingSender bookingId="b1" active={false} />));
    expect(geo.clearWatch).toHaveBeenCalledWith(7);
    expect(sentinel.release).toHaveBeenCalled();
    await tick(PING_INTERVAL_MS * 3);
    expect(client.sendPing).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("requests a screen wake lock and says so", async () => {
    mockGeolocation();
    const { request } = mockWakeLock();
    render(new FakeRealtimeClient());
    await tick(0);
    expect(request).toHaveBeenCalledWith("screen");
    expect(screen.getByText(/screen will stay on/)).toBeInTheDocument();
  });

  it("asks to keep the page open when there is no wake lock", async () => {
    mockGeolocation();
    render(new FakeRealtimeClient());
    await tick(0);
    expect(screen.getByText(/Keep this page open/)).toBeInTheDocument();
  });

  it("explains a blocked location with instructions and a retry that watches again", async () => {
    const { geo, fail } = mockGeolocation();
    render(new FakeRealtimeClient());
    await tick(0);
    fail(1); // PERMISSION_DENIED
    expect(screen.getByRole("alert")).toHaveTextContent("Location is blocked");
    expect(screen.getByText(/Allow location for this site/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await tick(0);
    expect(geo.watchPosition).toHaveBeenCalledTimes(2);
  });

  it("reports an unavailable location differently from a denied one", async () => {
    const { fail } = mockGeolocation();
    render(new FakeRealtimeClient());
    await tick(0);
    fail(2); // POSITION_UNAVAILABLE
    expect(screen.getByTestId("tracking-sender-state")).toHaveAttribute(
      "data-state",
      "unavailable",
    );
  });

  it("says when the browser has no geolocation", async () => {
    Object.defineProperty(navigator, "geolocation", {
      configurable: true,
      value: undefined,
    });
    render(new FakeRealtimeClient());
    await tick(0);
    expect(screen.getByTestId("tracking-sender-state")).toHaveAttribute(
      "data-state",
      "unsupported",
    );
  });

  it("does not send a fix that is too inaccurate for the server", async () => {
    const { fix } = mockGeolocation();
    const client = new FakeRealtimeClient();
    render(client);
    fix(1, 2, 900);
    await tick(PING_INTERVAL_MS);
    expect(client.sendPing).not.toHaveBeenCalled();
    expect(screen.getByTestId("tracking-sender-state")).toHaveAttribute(
      "data-state",
      "weak",
    );
  });

  it("waits while the socket is down, then sends as soon as it is back", async () => {
    const { fix } = mockGeolocation();
    const client = new FakeRealtimeClient();
    client.state = "reconnecting";
    render(client);
    fix(1, 2);
    await tick(PING_INTERVAL_MS);
    expect(client.sendPing).not.toHaveBeenCalled();
    expect(screen.getByTestId("tracking-sender-state")).toHaveAttribute(
      "data-state",
      "offline",
    );
    act(() => client.setStatus("connected"));
    await tick(PING_INTERVAL_MS);
    expect(client.sendPing).toHaveBeenCalledTimes(1);
  });

  it("treats TRACKING_NOT_ACTIVE as 'the status moved on', not as a connection problem", async () => {
    const { fix } = mockGeolocation();
    const client = new FakeRealtimeClient();
    client.sendPing.mockRejectedValue(new RealtimeError("TRACKING_NOT_ACTIVE", "x"));
    render(client);
    fix(1, 2);
    await tick(PING_INTERVAL_MS);
    expect(client.sendPing).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("tracking-sender-state")).not.toHaveAttribute(
      "data-state",
      "offline",
    );
  });
});

import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import type { LiveInfo } from "@/lib/live/types";
import { renderWithIntl } from "@/test/intl";
import { VideoJoinView } from "./video-join-view";
import type { VideoLivekitModule } from "./use-video-room";

const NOW = Date.parse("2026-12-01T10:00:00Z");
const iso = (ms: number) => new Date(NOW + ms).toISOString();

const info = (over: Partial<LiveInfo> = {}): LiveInfo => ({
  state: "open",
  opensAt: iso(-60_000),
  closesAt: iso(3 * 3600_000),
  canJoin: true,
  room: "booking-b1",
  recording: {
    enabled: true,
    customerConsent: false,
    panditConsent: false,
    state: "none",
  },
  ...over,
});

class FakeRoom {
  static last: FakeRoom;
  static cameraError: Error | null = null;
  static micError: Error | null = null;
  handlers: Record<string, (...a: unknown[]) => void> = {};
  localParticipant = {
    setMicrophoneEnabled: vi.fn().mockImplementation(async (on: boolean) => {
      if (on && FakeRoom.micError) throw FakeRoom.micError;
    }),
    setCameraEnabled: vi.fn().mockImplementation(async (on: boolean) => {
      if (on && FakeRoom.cameraError) throw FakeRoom.cameraError;
    }),
    getTrackPublication: vi.fn().mockReturnValue(undefined),
  };
  remoteParticipants = { size: 0 };
  connect = vi.fn().mockResolvedValue(undefined);
  disconnect = vi.fn();
  constructor() {
    FakeRoom.last = this;
  }
  on(ev: string, cb: (...a: unknown[]) => void) {
    this.handlers[ev] = cb;
  }
  emit(ev: string, ...args: unknown[]) {
    this.handlers[ev]?.(...args);
  }
}
const EVENTS = {
  TrackSubscribed: "ts",
  TrackUnsubscribed: "tu",
  TrackMuted: "tm",
  TrackUnmuted: "tum",
  ParticipantConnected: "pc",
  ParticipantDisconnected: "pd",
  Reconnecting: "rc",
  Reconnected: "rcd",
  Disconnected: "dc",
  ConnectionQualityChanged: "cq",
};
const loader = async () =>
  ({ Room: FakeRoom, RoomEvent: EVENTS }) as unknown as VideoLivekitModule;
const good = { downKbps: 4000, upKbps: 3000, rttMs: 40 };

function makeApi(i: LiveInfo = info()) {
  return {
    info: vi.fn().mockResolvedValue(i),
    token: vi.fn().mockImplementation(async (_id: string, audioOnly = false) => ({
      url: "wss://lk.test",
      token: "tok",
      room: "booking-b1",
      expiresAt: iso(1800_000),
      audioOnly,
    })),
    networkCheck: vi
      .fn()
      .mockResolvedValue({ verdict: "good", recommendedMode: "video" }),
    setRecordingConsent: vi.fn().mockResolvedValue(info()),
  };
}

function setup(api = makeApi(), role: "customer" | "pandit" = "customer") {
  renderWithIntl(
    <VideoJoinView
      role={role}
      bookingId="b1"
      api={api}
      loader={loader}
      measure={async () => good}
      backHref="/account/bookings/b1"
    />,
  );
  return api;
}

beforeEach(() => {
  FakeRoom.cameraError = null;
  FakeRoom.micError = null;
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: NOW });
});
afterEach(() => vi.useRealTimers());

const ready = async () => {
  await screen.findByTestId("ready-to-join");
  await screen.findByTestId("verdict");
};

describe("states before the room", () => {
  it("counts down to opensAt and refetches when it reaches zero", async () => {
    const api = setup(
      makeApi(info({ state: "scheduled", canJoin: false, opensAt: iso(3000) })),
    );
    const countdown = await screen.findByTestId("countdown");
    expect(countdown).toHaveTextContent("00:03");
    api.info.mockResolvedValue(info());
    await act(async () => void vi.advanceTimersByTime(3500));
    await waitFor(() => expect(api.info).toHaveBeenCalledTimes(2));
    await screen.findByTestId("ready-to-join");
    expect(screen.queryByTestId("live-countdown")).not.toBeInTheDocument();
  });

  it("shows a closed state after the window", async () => {
    setup(makeApi(info({ state: "ended", canJoin: false })));
    expect(await screen.findByTestId("live-status")).toHaveTextContent(
      "This session has ended",
    );
  });

  it("shows blocked inside the window when the booking is not joinable", async () => {
    setup(makeApi(info({ canJoin: false })));
    expect(await screen.findByTestId("live-status")).toHaveTextContent(
      "Not ready to join yet",
    );
  });

  it("explains an offline booking", async () => {
    const api = makeApi();
    api.info.mockRejectedValue(
      new IdentityApiError({
        status: 409,
        code: "LIVE_NOT_ONLINE_BOOKING",
        message: "x",
      }),
    );
    setup(api);
    expect(await screen.findByTestId("live-status")).toHaveTextContent(
      "not an online booking",
    );
  });
});

describe("ready to join", () => {
  it("runs the network test, posts it and disables joining until the verdict is in", async () => {
    const api = setup();
    await ready();
    expect(api.networkCheck).toHaveBeenCalledWith("b1", good);
    expect(screen.getByTestId("verdict")).toHaveAttribute("data-verdict", "good");
    expect(screen.getByRole("button", { name: "Join with video" })).toBeEnabled();
  });

  it("a poor line recommends audio but still allows video", async () => {
    const api = makeApi();
    api.networkCheck.mockResolvedValue({ verdict: "poor", recommendedMode: "audio" });
    setup(api);
    await ready();
    expect(screen.getByTestId("verdict")).toHaveAttribute("data-verdict", "poor");
    expect(screen.getByRole("button", { name: "Join with video anyway" })).toBeEnabled();
  });

  it("falls back to the local verdict when the server cannot be reached", async () => {
    const api = makeApi();
    api.networkCheck.mockRejectedValue(new Error("offline"));
    setup(api);
    await ready();
    expect(screen.getByTestId("verdict")).toHaveAttribute("data-verdict", "good");
    expect(screen.getByTestId("precall")).toHaveTextContent(
      "verdict is from your device only",
    );
  });

  it("the recording consent checkbox posts the choice (customer wording) and shows the waiting state", async () => {
    const api = setup();
    await ready();
    const box = within(screen.getByTestId("recording-consent")).getByRole("checkbox");
    await userEvent.click(box);
    expect(api.setRecordingConsent).toHaveBeenCalledWith("b1", true);
    await waitFor(() => expect(box).toBeChecked());
    expect(screen.getByTestId("recording-consent")).toHaveTextContent(
      "only if the other person agrees",
    );
  });

  it("hides the consent checkbox when recording is switched off on the server", async () => {
    setup(
      makeApi(
        info({
          recording: {
            enabled: false,
            customerConsent: false,
            panditConsent: false,
            state: "none",
          },
        }),
      ),
    );
    await ready();
    expect(screen.queryByTestId("recording-consent")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Join with video" })).toBeEnabled();
  });

  it("the pandit reads the session and tests the network through the shared /bookings paths", async () => {
    // The API object is injected here, so the path check lives in lib/api/phase8.test.ts; this
    // asserts the pandit flow still runs end to end with its own consent wording.
    const api = setup(makeApi(), "pandit");
    await ready();
    expect(api.networkCheck).toHaveBeenCalledWith("b1", good);
    expect(screen.getByTestId("recording-consent")).toHaveTextContent(
      "I agree that this session may be recorded",
    );
  });

  it("shows that both agreed, and the pandit has their own wording", async () => {
    setup(
      makeApi(
        info({
          recording: {
            enabled: true,
            customerConsent: true,
            panditConsent: true,
            state: "none",
          },
        }),
      ),
      "pandit",
    );
    await ready();
    const fs = screen.getByTestId("recording-consent");
    expect(fs).toHaveTextContent("Both of you agreed");
    expect(fs).not.toHaveTextContent("download the recording");
  });

  it("locks the consent once the session is live", async () => {
    setup(makeApi(info({ state: "live" })));
    await ready();
    expect(
      within(screen.getByTestId("recording-consent")).getByRole("checkbox"),
    ).toBeDisabled();
  });
});

describe("in the room", () => {
  async function join(label: string, api = setup()) {
    await ready();
    await userEvent.click(screen.getByRole("button", { name: label }));
    await screen.findByTestId("live-room");
    return api;
  }

  it("joining with video asks for a video token, publishes mic and camera", async () => {
    const api = await join("Join with video");
    expect(api.token).toHaveBeenCalledWith("b1", false);
    const room = FakeRoom.last;
    expect(room.connect).toHaveBeenCalledWith("wss://lk.test", "tok");
    await waitFor(() =>
      expect(room.localParticipant.setCameraEnabled).toHaveBeenCalledWith(true),
    );
    expect(room.localParticipant.setMicrophoneEnabled).toHaveBeenCalledWith(true);
    expect(screen.getByTestId("room-status")).toHaveTextContent("Waiting for the pandit");
  });

  it("joining audio only asks for an audio-only token and never touches the camera", async () => {
    const api = await join("Join audio only");
    expect(api.token).toHaveBeenCalledWith("b1", true);
    expect(FakeRoom.last.localParticipant.setCameraEnabled).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Turn video on" })).toBeInTheDocument();
  });

  it("a denied camera drops to audio only with an explanation", async () => {
    FakeRoom.cameraError = Object.assign(new Error("Permission denied (video)"), {
      name: "NotAllowedError",
    });
    await join("Join with video");
    expect(await screen.findByTestId("fallback-note")).toHaveTextContent(
      "camera could not be used",
    );
    expect(screen.getByTestId("device-note")).toHaveTextContent("camera is blocked");
    expect(screen.getByRole("button", { name: "Turn video on" })).toBeInTheDocument();
  });

  it("shows reconnecting, then recovers", async () => {
    await join("Join with video");
    await act(async () => FakeRoom.last.emit(EVENTS.Reconnecting));
    expect(await screen.findByTestId("reconnecting")).toBeInTheDocument();
    await act(async () => FakeRoom.last.emit(EVENTS.Reconnected));
    expect(screen.queryByTestId("reconnecting")).not.toBeInTheDocument();
  });

  it("falls back to audio only automatically when the connection stays poor", async () => {
    await join("Join with video");
    const room = FakeRoom.last;
    await act(async () =>
      room.emit(EVENTS.ConnectionQualityChanged, "poor", room.localParticipant),
    );
    await act(async () => void vi.advanceTimersByTime(10_000));
    await waitFor(() =>
      expect(room.localParticipant.setCameraEnabled).toHaveBeenCalledWith(false),
    );
    expect(await screen.findByTestId("fallback-note")).toHaveTextContent(
      "switched to audio only",
    );
    expect(screen.getByRole("button", { name: "Turn video on" })).toBeInTheDocument();
  });

  it("the manual audio-only toggle turns the camera off, and back on re-joins with a video token", async () => {
    const api = await join("Join with video");
    await userEvent.click(screen.getByRole("button", { name: "Audio only" }));
    await waitFor(() =>
      expect(FakeRoom.last.localParticipant.setCameraEnabled).toHaveBeenCalledWith(false),
    );
    expect(screen.getByTestId("fallback-note")).toHaveTextContent(
      "You are in audio only",
    );
    // Joined with a video token: the camera can be re-enabled on the same connection.
    await userEvent.click(screen.getByRole("button", { name: "Turn video on" }));
    await waitFor(() =>
      expect(FakeRoom.last.localParticipant.setCameraEnabled).toHaveBeenLastCalledWith(
        true,
      ),
    );
    expect(api.token).toHaveBeenCalledTimes(1);
  });

  it("from an audio-only join, turning video on needs a new token", async () => {
    const api = await join("Join audio only");
    const first = FakeRoom.last;
    await userEvent.click(screen.getByRole("button", { name: "Turn video on" }));
    await waitFor(() => expect(api.token).toHaveBeenCalledTimes(2));
    expect(api.token).toHaveBeenLastCalledWith("b1", false);
    expect(first.disconnect).toHaveBeenCalled();
  });

  it("a microphone refusal is reported but the call stays up", async () => {
    FakeRoom.micError = Object.assign(new Error("microphone blocked"), {
      name: "NotAllowedError",
    });
    await join("Join with video");
    expect(await screen.findByTestId("device-note")).toHaveTextContent(
      "microphone is blocked",
    );
    expect(screen.getByRole("button", { name: "Unmute" })).toBeInTheDocument();
  });

  it("leaving ends the call and offers a rejoin", async () => {
    await join("Join with video");
    await userEvent.click(screen.getByRole("button", { name: "Leave" }));
    expect(await screen.findByTestId("live-status")).toHaveTextContent(
      "You left the room",
    );
    expect(FakeRoom.last.disconnect).toHaveBeenCalled();
  });

  it("a token error is shown and the page stays usable", async () => {
    const api = makeApi();
    api.token.mockRejectedValue(
      new IdentityApiError({
        status: 409,
        code: "LIVE_NOT_OPEN",
        message: "x",
        details: { opensAt: iso(5000) },
      }),
    );
    setup(api);
    await ready();
    await userEvent.click(screen.getByRole("button", { name: "Join with video" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("not open yet");
    expect(screen.getByTestId("ready-to-join")).toBeInTheDocument();
  });
});

import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { FakeRealtimeClient, withRealtime } from "@/test/fake-realtime";
import { renderWithIntl } from "@/test/intl";
import { CallPanel } from "./call-panel";
import type { CallRoom, LivekitModule } from "./use-call";

vi.mock("@/lib/session", () => ({
  useSession: () => ({ status: "authenticated", me: { id: "u1" } }),
}));

const EVENTS = {
  TrackSubscribed: "trackSubscribed",
  TrackUnsubscribed: "trackUnsubscribed",
  ParticipantConnected: "participantConnected",
  ParticipantDisconnected: "participantDisconnected",
  Disconnected: "disconnected",
};

/** A livekit-client `Room` stand-in: records calls, lets the test fire room events. */
class MockRoom implements CallRoom {
  static last: MockRoom;
  listeners = new Map<string, (...a: never[]) => void>();
  remoteParticipants = { size: 0 };
  connect = vi.fn(async () => undefined);
  disconnect = vi.fn();
  setMic = vi.fn(async () => undefined);
  localParticipant = { setMicrophoneEnabled: this.setMic };
  constructor() {
    MockRoom.last = this;
  }
  on(event: string, listener: (...a: never[]) => void) {
    this.listeners.set(event, listener);
    return this;
  }
  fire(event: string, ...args: unknown[]) {
    (this.listeners.get(event) as ((...a: unknown[]) => void) | undefined)?.(...args);
  }
}
const loader = async (): Promise<LivekitModule> => ({
  Room: MockRoom as unknown as LivekitModule["Room"],
  RoomEvent: EVENTS as LivekitModule["RoomEvent"],
});

const token = {
  url: "wss://lk.example.test",
  token: "jwt",
  room: "booking-b1",
  expiresAt: "x",
};
const api = () => ({ callToken: vi.fn().mockResolvedValue(token) });

function render(callApi = api(), client?: FakeRealtimeClient) {
  renderWithIntl(
    withRealtime(
      client,
      <CallPanel bookingId="b1" api={callApi} partyName="Ramesh" loader={loader} />,
    ),
  );
  return callApi;
}

describe("CallPanel", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    document.querySelectorAll("[data-call-audio]").forEach((n) => n.remove());
  });

  it("joins the LiveKit room with the minted token and publishes the microphone", async () => {
    const user = userEvent.setup();
    const callApi = render();
    expect(
      screen.getByText(/Neither of you sees the other’s phone number/),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Call Ramesh" }));
    await waitFor(() => expect(callApi.callToken).toHaveBeenCalledWith("b1"));
    await waitFor(() =>
      expect(MockRoom.last.connect).toHaveBeenCalledWith("wss://lk.example.test", "jwt"),
    );
    await waitFor(() => expect(MockRoom.last.setMic).toHaveBeenCalledWith(true));
    expect(await screen.findByTestId("call-state")).toHaveTextContent(
      "waiting for them to join",
    );
  });

  it("shows 'connected' when the other person is in the room and plays their audio", async () => {
    const user = userEvent.setup();
    render();
    await user.click(screen.getByRole("button", { name: "Call Ramesh" }));
    await screen.findByTestId("call-state");
    const attach = vi.fn(() => document.createElement("audio"));
    act(() => {
      MockRoom.last.remoteParticipants = { size: 1 };
      MockRoom.last.fire(EVENTS.ParticipantConnected);
      MockRoom.last.fire(EVENTS.TrackSubscribed, {
        kind: "audio",
        attach,
        detach: vi.fn(),
      });
      MockRoom.last.fire(EVENTS.TrackSubscribed, {
        kind: "video",
        attach,
        detach: vi.fn(),
      });
    });
    expect(screen.getByTestId("call-state")).toHaveTextContent(
      "You are on a call with Ramesh",
    );
    expect(attach).toHaveBeenCalledTimes(1); // audio only
    expect(document.querySelectorAll("[data-call-audio]")).toHaveLength(1);
  });

  it("mutes and unmutes", async () => {
    const user = userEvent.setup();
    render();
    await user.click(screen.getByRole("button", { name: "Call Ramesh" }));
    const mute = await screen.findByRole("button", { name: "Mute" });
    await user.click(mute);
    await waitFor(() => expect(MockRoom.last.setMic).toHaveBeenLastCalledWith(false));
    const unmute = await screen.findByRole("button", { name: "Unmute" });
    expect(unmute).toHaveAttribute("aria-pressed", "true");
    await user.click(unmute);
    await waitFor(() => expect(MockRoom.last.setMic).toHaveBeenLastCalledWith(true));
  });

  it("hangs up: leaves the room, removes the audio and offers to call again", async () => {
    const user = userEvent.setup();
    render();
    await user.click(screen.getByRole("button", { name: "Call Ramesh" }));
    await screen.findByTestId("call-state");
    const detach = vi.fn();
    act(() =>
      MockRoom.last.fire(EVENTS.TrackSubscribed, {
        kind: "audio",
        attach: () => document.createElement("audio"),
        detach,
      }),
    );
    await user.click(screen.getByRole("button", { name: "Hang up" }));
    expect(MockRoom.last.disconnect).toHaveBeenCalled();
    expect(detach).toHaveBeenCalled();
    expect(
      await screen.findByRole("button", { name: "Call Ramesh" }),
    ).toBeInTheDocument();
  });

  it("returns to idle when the room disconnects on its own", async () => {
    const user = userEvent.setup();
    render();
    await user.click(screen.getByRole("button", { name: "Call Ramesh" }));
    await screen.findByTestId("call-state");
    act(() => MockRoom.last.fire(EVENTS.Disconnected));
    expect(
      await screen.findByRole("button", { name: "Call Ramesh" }),
    ).toBeInTheDocument();
  });

  it("explains a refused token (outside the call window)", async () => {
    const user = userEvent.setup();
    const callApi = api();
    callApi.callToken.mockRejectedValue(
      new IdentityApiError({ status: 403, code: "CALL_NOT_ALLOWED", message: "x" }),
    );
    render(callApi);
    await user.click(screen.getByRole("button", { name: "Call Ramesh" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "30 minutes before the puja",
    );
    expect(screen.getByRole("button", { name: "Call Ramesh" })).toBeEnabled();
  });

  it("says calls are not available when LiveKit is not configured", async () => {
    const user = userEvent.setup();
    const callApi = api();
    callApi.callToken.mockRejectedValue(
      new IdentityApiError({ status: 503, code: "CALLS_NOT_CONFIGURED", message: "x" }),
    );
    render(callApi);
    await user.click(screen.getByRole("button", { name: "Call Ramesh" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Calls aren’t available yet",
    );
  });

  it("keeps the call when the microphone is blocked, and says how to fix it", async () => {
    const user = userEvent.setup();
    render();
    // Make the mic publish fail with a permission error once the room exists.
    const original = MockRoom.prototype.on;
    MockRoom.prototype.on = function (
      this: MockRoom,
      e: string,
      l: (...a: never[]) => void,
    ) {
      this.setMic.mockRejectedValueOnce(
        Object.assign(new Error("denied"), { name: "NotAllowedError" }),
      );
      return original.call(this, e, l);
    };
    try {
      await user.click(screen.getByRole("button", { name: "Call Ramesh" }));
      expect(await screen.findByText(/microphone is blocked/)).toBeInTheDocument();
      expect(screen.getByTestId("call-state")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Unmute" })).toBeInTheDocument();
    } finally {
      MockRoom.prototype.on = original;
    }
  });

  it("answers an incoming call event with a banner and an Answer button", async () => {
    const user = userEvent.setup();
    const client = new FakeRealtimeClient();
    const callApi = render(api(), client);
    act(() => client.emit("call.incoming", { bookingId: "other", from: "pandit" }));
    expect(screen.queryByText(/is calling you/)).toBeNull();
    act(() => client.emit("call.incoming", { bookingId: "b1", from: "pandit" }));
    expect(screen.getByText("Ramesh is calling you.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Answer the call" }));
    await waitFor(() => expect(callApi.callToken).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(screen.queryByText(/is calling you/)).toBeNull());
  });
});

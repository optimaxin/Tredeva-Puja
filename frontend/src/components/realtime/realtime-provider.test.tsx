import { act, render, renderHook, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { FakeRealtimeClient } from "@/test/fake-realtime";
import {
  RealtimeProvider,
  useBookingRoom,
  useRealtimeClient,
  useRealtimeEvent,
  useRealtimeStatus,
} from "./realtime-provider";

const session = vi.hoisted(() => ({
  value: { status: "authenticated", me: { id: "u1" } } as {
    status: string;
    me: { id: string } | null;
  },
}));
vi.mock("@/lib/session", () => ({ useSession: () => session.value }));

beforeEach(() => {
  session.value = { status: "authenticated", me: { id: "u1" } };
});

function wrapper(client: FakeRealtimeClient) {
  const Wrapper = ({ children }: { children: React.ReactNode }) => (
    <RealtimeProvider client={client}>{children}</RealtimeProvider>
  );
  return Wrapper;
}

describe("RealtimeProvider and hooks", () => {
  it("connects for a signed-in user and disconnects on unmount", () => {
    const client = new FakeRealtimeClient();
    const { unmount } = render(
      <RealtimeProvider client={client}>
        <span>child</span>
      </RealtimeProvider>,
    );
    expect(client.connect).toHaveBeenCalledTimes(1);
    unmount();
    expect(client.disconnect).toHaveBeenCalledTimes(1);
  });

  it("does not connect for anonymous visitors", () => {
    session.value = { status: "anonymous", me: null };
    const client = new FakeRealtimeClient();
    render(
      <RealtimeProvider client={client}>
        <span>child</span>
      </RealtimeProvider>,
    );
    expect(client.connect).not.toHaveBeenCalled();
    expect(screen.getByText("child")).toBeInTheDocument();
  });

  it("exposes no client outside a provider (components then poll)", () => {
    const { result } = renderHook(() => ({
      client: useRealtimeClient(),
      status: useRealtimeStatus(),
    }));
    expect(result.current).toEqual({ client: null, status: "idle" });
  });

  it("follows the connection status", () => {
    const client = new FakeRealtimeClient();
    client.state = "connecting";
    const { result } = renderHook(() => useRealtimeStatus(), {
      wrapper: wrapper(client),
    });
    expect(result.current).toBe("connecting");
    act(() => client.setStatus("connected"));
    expect(result.current).toBe("connected");
    act(() => client.setStatus("reconnecting"));
    expect(result.current).toBe("reconnecting");
  });

  it("delivers events to the latest handler and stops after unmount", () => {
    const client = new FakeRealtimeClient();
    const first = vi.fn();
    const second = vi.fn();
    const { rerender, unmount } = renderHook(
      ({ handler }) => useRealtimeEvent("chat.closed", handler),
      { wrapper: wrapper(client), initialProps: { handler: first } },
    );
    rerender({ handler: second });
    act(() => client.emit("chat.closed", { bookingId: "b1" }));
    expect(first).not.toHaveBeenCalled();
    expect(second).toHaveBeenCalledWith({ bookingId: "b1" });
    unmount();
    act(() => client.emit("chat.closed", { bookingId: "b1" }));
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("joins a booking room while mounted and leaves after", () => {
    const client = new FakeRealtimeClient();
    const { rerender, unmount } = renderHook(({ id }) => useBookingRoom(id), {
      wrapper: wrapper(client),
      initialProps: { id: "b1" as string | null },
    });
    expect(client.joined).toEqual(["b1"]);
    rerender({ id: "b2" });
    expect(client.left).toEqual(["b1"]);
    expect(client.joined).toEqual(["b1", "b2"]);
    rerender({ id: null });
    unmount();
    expect(client.left).toEqual(["b1", "b2"]);
  });
});

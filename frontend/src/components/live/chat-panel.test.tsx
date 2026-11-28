import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { RealtimeError } from "@/lib/realtime/client";
import { chatMessage, FakeRealtimeClient, withRealtime } from "@/test/fake-realtime";
import { renderWithIntl } from "@/test/intl";
import { ChatPanel } from "./chat-panel";
import { CHAT_POLL_MS, mergeMessages } from "./use-chat";

vi.mock("@/lib/session", () => ({
  useSession: () => ({ status: "authenticated", me: { id: "u1" } }),
}));

function makeApi(items = [chatMessage()], over = {}) {
  return {
    messages: vi
      .fn()
      .mockResolvedValue({
        items,
        nextCursor: null,
        open: true,
        closesAt: null,
        ...over,
      }),
    send: vi
      .fn()
      .mockImplementation(async (bookingId: string, body: string) =>
        chatMessage({
          id: "http-1",
          bookingId,
          body,
          mine: true,
          senderRole: "customer",
        }),
      ),
  };
}

const render = (
  api: ReturnType<typeof makeApi>,
  client?: FakeRealtimeClient,
  chatOpen = true,
) =>
  renderWithIntl(
    withRealtime(
      client,
      <ChatPanel bookingId="b1" api={api} chatOpen={chatOpen} partyName="Ramesh" />,
    ),
  );

describe("mergeMessages", () => {
  it("dedupes by id, sorts oldest first and keeps the sender's notice", () => {
    const a = chatMessage({ id: "a", createdAt: "2026-12-01T03:00:00.000Z" });
    const b = chatMessage({ id: "b", createdAt: "2026-12-01T03:01:00.000Z" });
    const withNotice = {
      ...b,
      notice: { code: "CONTACT_SHARING_NOT_ALLOWED" as const, message: "n" },
    };
    const merged = mergeMessages([withNotice, a], [b, a]);
    expect(merged.map((m) => m.id)).toEqual(["a", "b"]);
    expect(merged[1]!.notice).toBeDefined();
  });
});

describe("ChatPanel", () => {
  beforeEach(() => vi.clearAllMocks());

  it("shows the history in a polite live region with the other person's name", async () => {
    render(makeApi([chatMessage({ body: "Namaste ji" })]));
    expect(await screen.findByText("Namaste ji")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Chat with Ramesh" })).toBeInTheDocument();
    const log = screen.getByRole("log", { name: "Messages" });
    expect(log).toHaveAttribute("aria-live", "polite");
  });

  it("orders newest-first API pages oldest first", async () => {
    render(
      makeApi([
        chatMessage({ id: "2", body: "second", createdAt: "2026-12-01T03:05:00.000Z" }),
        chatMessage({ id: "1", body: "first", createdAt: "2026-12-01T03:00:00.000Z" }),
      ]),
    );
    const log = await screen.findByRole("log");
    await within(log).findByText("first");
    const text = log.textContent ?? "";
    expect(text.indexOf("first")).toBeLessThan(text.indexOf("second"));
  });

  it("shows a masked message as received and labels the masking", async () => {
    render(
      makeApi([chatMessage({ body: "Call me on ••••", masked: true, flagged: true })]),
    );
    expect(await screen.findByText("Call me on ••••")).toBeInTheDocument();
    expect(screen.getByText("Contact details were hidden")).toBeInTheDocument();
    // The recipient never sees the contact-sharing notice meant for the sender.
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("shows the sender their own flagged message unmasked, with the gentle notice", async () => {
    render(
      makeApi([
        chatMessage({
          id: "mine",
          mine: true,
          senderRole: "customer",
          body: "call 9876543210",
          flagged: true,
        }),
      ]),
    );
    expect(await screen.findByText("call 9876543210")).toBeInTheDocument();
    expect(screen.getByRole("note")).toHaveTextContent(
      "Sharing phone numbers or other contact details isn’t allowed here",
    );
  });

  it("shows the notice from the send answer too", async () => {
    const user = userEvent.setup();
    const api = makeApi([]);
    const client = new FakeRealtimeClient();
    client.sendChat.mockResolvedValue({
      ...chatMessage({
        id: "s1",
        mine: true,
        senderRole: "customer",
        body: "9876543210",
      }),
      notice: { code: "CONTACT_SHARING_NOT_ALLOWED", message: "no" },
    });
    render(api, client);
    await user.type(await screen.findByLabelText("Your message"), "9876543210");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("note")).toBeInTheDocument();
  });

  it("marks a purged message as removed", async () => {
    render(makeApi([chatMessage({ body: null, purged: true })], { open: false }));
    expect(
      await screen.findByText("This message was removed to protect privacy."),
    ).toBeInTheDocument();
  });

  it("is read-only once the conversation is closed", async () => {
    render(
      makeApi([chatMessage({ body: "Dhanyavad" })], { open: false }),
      undefined,
      true,
    );
    expect(await screen.findByText("Dhanyavad")).toBeInTheDocument();
    expect(screen.getByTestId("chat-closed")).toHaveTextContent(
      "This conversation is closed",
    );
    expect(screen.queryByLabelText("Your message")).toBeNull();
    expect(screen.queryByRole("button", { name: "Send" })).toBeNull();
  });

  it("is closed from the booking's own flag as well", async () => {
    render(makeApi(), undefined, false);
    expect(await screen.findByTestId("chat-closed")).toBeInTheDocument();
  });

  it("closes live on a chat.closed event", async () => {
    const client = new FakeRealtimeClient();
    render(makeApi(), client);
    await screen.findByLabelText("Your message");
    act(() => client.emit("chat.closed", { bookingId: "b1" }));
    expect(await screen.findByTestId("chat-closed")).toBeInTheDocument();
    act(() => client.emit("chat.closed", { bookingId: "other" }));
  });

  it("receives a live message once, even if the ack and the event both carry it", async () => {
    const user = userEvent.setup();
    const client = new FakeRealtimeClient();
    render(makeApi([]), client);
    await user.type(await screen.findByLabelText("Your message"), "Hello");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(client.sendChat).toHaveBeenCalledWith("b1", "Hello", expect.any(String)),
    );
    const clientId = client.sendChat.mock.calls[0]![2];
    act(() =>
      client.emit(
        "chat.message",
        chatMessage({ id: `sent-${clientId}`, body: "Hello", mine: true }),
      ),
    );
    act(() => client.emit("chat.message", chatMessage({ id: "in-1", body: "Pranam" })));
    expect(await screen.findByText("Pranam")).toBeInTheDocument();
    expect(screen.getAllByText("Hello")).toHaveLength(1);
  });

  it("ignores events for another booking", async () => {
    const client = new FakeRealtimeClient();
    render(makeApi([]), client);
    await screen.findByLabelText("Your message");
    act(() =>
      client.emit(
        "chat.message",
        chatMessage({ id: "x", bookingId: "other", body: "Not for you" }),
      ),
    );
    expect(screen.queryByText("Not for you")).toBeNull();
  });

  it("sends over the socket when it is live, and clears the box", async () => {
    const user = userEvent.setup();
    const api = makeApi([]);
    const client = new FakeRealtimeClient();
    render(api, client);
    const box = await screen.findByLabelText("Your message");
    await user.type(box, "On my way");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(client.sendChat).toHaveBeenCalledTimes(1));
    expect(api.send).not.toHaveBeenCalled();
    await waitFor(() => expect(box).toHaveValue(""));
  });

  it("sends with Enter and keeps a newline on Shift+Enter", async () => {
    const user = userEvent.setup();
    const client = new FakeRealtimeClient();
    render(makeApi([]), client);
    const box = await screen.findByLabelText("Your message");
    await user.type(box, "line one{Shift>}{Enter}{/Shift}line two");
    expect(box).toHaveValue("line one\nline two");
    await user.type(box, "{Enter}");
    await waitFor(() =>
      expect(client.sendChat).toHaveBeenCalledWith(
        "b1",
        "line one\nline two",
        expect.any(String),
      ),
    );
  });

  it("falls back to HTTP, with the same clientId, when the socket is down", async () => {
    const user = userEvent.setup();
    const api = makeApi([]);
    const client = new FakeRealtimeClient();
    client.state = "reconnecting";
    render(api, client);
    await user.type(await screen.findByLabelText("Your message"), "Hi");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() =>
      expect(api.send).toHaveBeenCalledWith("b1", "Hi", expect.any(String)),
    );
    expect(client.sendChat).not.toHaveBeenCalled();
    expect(await screen.findByText("Hi")).toBeInTheDocument();
  });

  it("retries over HTTP with the same clientId when the socket send times out", async () => {
    const user = userEvent.setup();
    const api = makeApi([]);
    const client = new FakeRealtimeClient();
    client.sendChat.mockRejectedValue(new RealtimeError("TIMEOUT", "slow"));
    render(api, client);
    await user.type(await screen.findByLabelText("Your message"), "Hi");
    await user.click(screen.getByRole("button", { name: "Send" }));
    await waitFor(() => expect(api.send).toHaveBeenCalledTimes(1));
    expect(api.send.mock.calls[0]![2]).toBe(client.sendChat.mock.calls[0]![2]);
  });

  it("explains a rate limit and keeps the text", async () => {
    const user = userEvent.setup();
    const client = new FakeRealtimeClient();
    client.sendChat.mockRejectedValue(new RealtimeError("CHAT_RATE_LIMITED", "fast"));
    render(makeApi([]), client);
    const box = await screen.findByLabelText("Your message");
    await user.type(box, "Hi");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("too fast");
    expect(box).toHaveValue("Hi");
  });

  it("a CHAT_CLOSED answer closes the panel", async () => {
    const user = userEvent.setup();
    const api = makeApi([]);
    api.send.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "CHAT_CLOSED", message: "x" }),
    );
    render(api);
    await user.type(await screen.findByLabelText("Your message"), "Hi");
    await user.click(screen.getByRole("button", { name: "Send" }));
    expect(await screen.findByTestId("chat-closed")).toBeInTheDocument();
  });

  it("polls for new messages while the socket is down", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const api = makeApi([chatMessage({ id: "1", body: "old" })]);
      const client = new FakeRealtimeClient();
      client.state = "reconnecting";
      render(api, client);
      await screen.findByText("old");
      api.messages.mockResolvedValue({
        items: [
          chatMessage({ id: "2", body: "fresh", createdAt: "2026-12-01T04:00:00.000Z" }),
        ],
        nextCursor: null,
        open: true,
        closesAt: null,
      });
      await act(async () => {
        await vi.advanceTimersByTimeAsync(CHAT_POLL_MS + 100);
      });
      expect(await screen.findByText("fresh")).toBeInTheDocument();
      expect(screen.getByText("old")).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not poll while the socket is live", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const api = makeApi();
      render(api, new FakeRealtimeClient());
      await screen.findByText("Namaste");
      const calls = api.messages.mock.calls.length;
      await act(async () => {
        await vi.advanceTimersByTimeAsync(CHAT_POLL_MS * 3);
      });
      expect(api.messages.mock.calls.length).toBe(calls);
    } finally {
      vi.useRealTimers();
    }
  });

  it("loads earlier messages with the cursor", async () => {
    const user = userEvent.setup();
    const api = makeApi([
      chatMessage({ id: "2", body: "newer", createdAt: "2026-12-01T05:00:00.000Z" }),
    ]);
    api.messages.mockResolvedValueOnce({
      items: [
        chatMessage({ id: "2", body: "newer", createdAt: "2026-12-01T05:00:00.000Z" }),
      ],
      nextCursor: "cur",
      open: true,
      closesAt: null,
    });
    render(api);
    await screen.findByText("newer");
    api.messages.mockResolvedValueOnce({
      items: [
        chatMessage({ id: "1", body: "older", createdAt: "2026-12-01T03:00:00.000Z" }),
      ],
      nextCursor: null,
      open: true,
      closesAt: null,
    });
    await user.click(screen.getByRole("button", { name: "Show earlier messages" }));
    expect(await screen.findByText("older")).toBeInTheDocument();
    expect(api.messages).toHaveBeenLastCalledWith("b1", { cursor: "cur", limit: 50 });
  });

  it("counts down the remaining characters near the 1000 limit", async () => {
    const user = userEvent.setup();
    render(makeApi([]));
    const box = await screen.findByLabelText("Your message");
    await user.click(box);
    await user.paste("x".repeat(950));
    expect(screen.getByText("50 characters left")).toBeInTheDocument();
    expect(box).toHaveAttribute("maxlength", "1000");
  });
});

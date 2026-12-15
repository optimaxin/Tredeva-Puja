import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type * as NotificationsModule from "@/lib/api/notifications";
import type { AppNotification } from "@/lib/api/notifications";
import { FakeRealtimeClient, withRealtime } from "@/test/fake-realtime";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({
  session: { status: "authenticated", roles: ["customer"] as string[], me: { id: "u1" } },
  auth: { user: { uid: "u1" } as object | null },
  push: { state: "default" as string, busy: false, enable: vi.fn() },
}));
vi.mock("@/lib/session", () => ({ useSession: () => h.session }));
vi.mock("@/lib/firebase", () => ({ useAuth: () => h.auth }));
vi.mock("./use-push", () => ({ usePush: () => h.push }));
vi.mock("@/lib/api/notifications", async (importOriginal) => ({
  ...(await importOriginal<typeof NotificationsModule>()),
  notificationsApi: {
    list: vi.fn(async () => ({ items: [], nextCursor: null, unread: 3 })),
  },
}));
vi.mock("@/lib/push/register", () => ({ syncPushToken: vi.fn(async () => null) }));
vi.mock("@/lib/api/whatsapp", () => ({
  whatsappApi: {
    get: vi.fn(async () => ({
      available: false,
      hasVerifiedPhone: false,
      status: "none",
      changedAt: null,
    })),
    set: vi.fn(),
  },
}));

import { NotificationsBell, notificationsPath } from "./notifications-bell";
import { NotificationsList } from "./notifications-list";
import { NOTIFICATIONS_POLL_MS } from "./use-notifications";

const note = (over: Partial<AppNotification> = {}): AppNotification => ({
  id: "n1",
  template: "pandit_en_route",
  title: "Your pandit is on the way",
  body: "Ramesh has left for your puja.",
  data: { bookingId: "b1" },
  priority: "urgent",
  readAt: null,
  createdAt: "2026-12-01T03:00:00.000Z",
  ...over,
});
function makeApi(items = [note()], unread = 1) {
  return {
    list: vi.fn().mockResolvedValue({ items, nextCursor: null, unread }),
    markRead: vi.fn().mockResolvedValue(undefined),
    markAllRead: vi.fn().mockResolvedValue(undefined),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  h.session = { status: "authenticated", roles: ["customer"], me: { id: "u1" } };
  h.auth = { user: { uid: "u1" } };
  h.push = { state: "default", busy: false, enable: vi.fn() };
});

describe("NotificationsList", () => {
  it("lists notifications, marks unread ones, and links to the booking", async () => {
    renderWithIntl(<NotificationsList api={makeApi()} />);
    const row = await screen.findByTestId("notification-n1");
    expect(row).toHaveTextContent("Your pandit is on the way");
    expect(row).toHaveAttribute("data-unread", "true");
    expect(row).toHaveTextContent("New");
    expect(row).toHaveTextContent("Urgent");
    expect(
      screen.getByRole("link", { name: /Your pandit is on the way/ }),
    ).toHaveAttribute("href", "/account/bookings/b1");
    expect(screen.getByText("1 unread notification")).toBeInTheDocument();
  });

  it("marks one as read when opened", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    renderWithIntl(<NotificationsList api={api} />);
    await user.click(
      await screen.findByRole("link", { name: /Your pandit is on the way/ }),
    );
    await waitFor(() => expect(api.markRead).toHaveBeenCalledWith("n1"));
    expect(screen.getByTestId("notification-n1")).not.toHaveAttribute("data-unread");
    expect(screen.getByText("You’re all caught up.")).toBeInTheDocument();
  });

  it("marks all as read, and disables the button when nothing is unread", async () => {
    const user = userEvent.setup();
    const api = makeApi([note(), note({ id: "n2", title: "Second" })], 2);
    renderWithIntl(<NotificationsList api={api} />);
    await screen.findByTestId("notification-n2");
    await user.click(screen.getByRole("button", { name: "Mark all as read" }));
    await waitFor(() => expect(api.markAllRead).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("button", { name: "Mark all as read" })).toBeDisabled();
    expect(screen.queryAllByText("New")).toHaveLength(0);
  });

  it("rolls back and reports when marking read fails", async () => {
    const user = userEvent.setup();
    const api = makeApi();
    api.markRead.mockRejectedValue(new Error("offline"));
    renderWithIntl(<NotificationsList api={api} />);
    await user.click(
      await screen.findByRole("link", { name: /Your pandit is on the way/ }),
    );
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.getByTestId("notification-n1")).toHaveAttribute("data-unread", "true");
  });

  it("has an empty state and a retryable error", async () => {
    const api = makeApi([], 0);
    const { unmount } = renderWithIntl(<NotificationsList api={api} />);
    expect(await screen.findByTestId("notifications-empty")).toBeInTheDocument();
    unmount();
    api.list.mockRejectedValueOnce(new Error("x"));
    renderWithIntl(<NotificationsList api={api} />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "couldn’t load your notifications",
    );
  });

  it("prepends a live notification and counts it as unread", async () => {
    const client = new FakeRealtimeClient();
    renderWithIntl(withRealtime(client, <NotificationsList api={makeApi([], 0)} />));
    await screen.findByTestId("notifications-empty");
    act(() => client.emit("notification.new", note({ id: "live1", title: "Live one" })));
    expect(await screen.findByTestId("notification-live1")).toHaveTextContent("Live one");
    expect(screen.getByText("1 unread notification")).toBeInTheDocument();
  });

  it("sends a pandit's chat notification to the job", async () => {
    h.session = { status: "authenticated", roles: ["pandit"], me: { id: "u1" } };
    renderWithIntl(
      <NotificationsList
        api={makeApi([
          note({
            template: "chat_message",
            data: { bookingId: "b1", fromRole: "customer" },
          }),
        ])}
      />,
    );
    expect(await screen.findByRole("link")).toHaveAttribute("href", "/pandit/jobs/b1");
  });

  it("offers to turn on push, and says nothing when push is unsupported or unconfigured", async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithIntl(<NotificationsList api={makeApi()} />);
    await screen.findByTestId("notification-n1");
    await user.click(screen.getByRole("button", { name: "Turn on notifications" }));
    expect(h.push.enable).toHaveBeenCalled();
    unmount();
    for (const state of ["unsupported", "unconfigured", "granted"]) {
      h.push.state = state;
      const view = renderWithIntl(<NotificationsList api={makeApi()} />);
      await screen.findByTestId("notification-n1");
      expect(screen.queryByTestId("push-card")).toBeNull();
      view.unmount();
    }
  });

  it("explains blocked notifications instead of offering the button", async () => {
    h.push.state = "denied";
    renderWithIntl(<NotificationsList api={makeApi()} />);
    expect(await screen.findByTestId("push-card")).toHaveTextContent(
      "blocked for this site",
    );
    expect(screen.queryByRole("button", { name: "Turn on notifications" })).toBeNull();
  });
});

describe("NotificationsBell", () => {
  it("shows the unread count in its name and badge", async () => {
    renderWithIntl(<NotificationsBell />);
    const link = await screen.findByRole("link", { name: "Notifications, 3 unread" });
    expect(link).toHaveAttribute("href", "/account/notifications");
    expect(screen.getByTestId("bell-count")).toHaveTextContent("3");
  });

  it("is hidden when signed out", () => {
    h.auth = { user: null };
    renderWithIntl(<NotificationsBell />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("points pandit-only accounts at the portal list", () => {
    expect(notificationsPath(["pandit"])).toBe("/pandit/notifications");
    expect(notificationsPath(["pandit", "customer"])).toBe("/account/notifications");
    expect(notificationsPath(["admin"])).toBe("/account/notifications");
  });
});

describe("unread count freshness", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());

  const bellApi = (unread: number) => ({
    list: vi.fn().mockResolvedValue({ items: [], nextCursor: null, unread }),
  });

  it("increments on a live notification instead of polling", async () => {
    const client = new FakeRealtimeClient();
    const { useUnreadCount } = await import("./use-notifications");
    const api = bellApi(2);
    function Probe() {
      return <span data-testid="count">{useUnreadCount(api)}</span>;
    }
    renderWithIntl(withRealtime(client, <Probe />));
    await waitFor(() => expect(screen.getByTestId("count")).toHaveTextContent("2"));
    act(() => client.emit("notification.new", note()));
    expect(screen.getByTestId("count")).toHaveTextContent("3");
    const calls = api.list.mock.calls.length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(NOTIFICATIONS_POLL_MS * 2);
    });
    expect(api.list.mock.calls.length).toBe(calls);
  });

  it("polls every minute while the socket is down", async () => {
    const client = new FakeRealtimeClient();
    client.state = "reconnecting";
    const { useUnreadCount } = await import("./use-notifications");
    const api = bellApi(0);
    function Probe() {
      return <span data-testid="count">{useUnreadCount(api)}</span>;
    }
    renderWithIntl(withRealtime(client, <Probe />));
    await waitFor(() => expect(api.list).toHaveBeenCalledTimes(1));
    api.list.mockResolvedValue({ items: [], nextCursor: null, unread: 4 });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(NOTIFICATIONS_POLL_MS + 100);
    });
    await waitFor(() => expect(screen.getByTestId("count")).toHaveTextContent("4"));
  });
});

import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as UsersModule from "@/lib/api/admin-users";
import type { AdminUserRow } from "@/lib/api/admin-users";
import { renderWithIntl } from "@/test/intl";

const api = vi.hoisted(() => ({ list: vi.fn() }));
vi.mock("@/lib/api/admin-users", async (importOriginal) => ({
  ...(await importOriginal<typeof UsersModule>()),
  adminUsersApi: api,
}));

import { UsersList } from "./users-list";

const user = (id: string, over: Partial<AdminUserRow> = {}): AdminUserRow => ({
  id,
  displayName: `User ${id}`,
  email: "u***@x.in",
  phone: "+91••••••3210",
  locale: "en",
  roles: ["customer"],
  createdAt: "2026-11-20T05:00:00Z",
  ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  api.list.mockResolvedValue({
    items: [user("1"), user("2", { roles: ["customer", "staff"] })],
    nextCursor: null,
  });
});

describe("UsersList", () => {
  it("shows masked contact details and role chips, with no edit controls", async () => {
    renderWithIntl(<UsersList />);
    const row = await screen.findByTestId("user-2");
    expect(within(row).getByText("+91••••••3210 · u***@x.in")).toBeInTheDocument();
    expect(within(row).getByText("Staff")).toBeInTheDocument();
    expect(within(row).getByText("Customer")).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /edit|remove|delete|grant/i }),
    ).not.toBeInTheDocument();
  });

  it("filters by role", async () => {
    const u = userEvent.setup();
    renderWithIntl(<UsersList />);
    await screen.findByTestId("user-1");
    await u.selectOptions(screen.getByLabelText("Filter by role"), "staff");
    await waitFor(() =>
      expect(api.list).toHaveBeenLastCalledWith({ role: "staff", limit: 25 }),
    );
  });

  it("loads more with the cursor and appends", async () => {
    api.list
      .mockResolvedValueOnce({ items: [user("1")], nextCursor: "c2" })
      .mockResolvedValueOnce({ items: [user("3")], nextCursor: null });
    const u = userEvent.setup();
    renderWithIntl(<UsersList />);
    await screen.findByTestId("user-1");
    await u.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByTestId("user-3")).toBeInTheDocument();
    expect(screen.getByTestId("user-1")).toBeInTheDocument();
    expect(api.list).toHaveBeenLastCalledWith({
      role: undefined,
      cursor: "c2",
      limit: 25,
    });
  });

  it("empty state", async () => {
    api.list.mockResolvedValue({ items: [], nextCursor: null });
    renderWithIntl(<UsersList />);
    expect(await screen.findByText("No users match.")).toBeInTheDocument();
  });
});

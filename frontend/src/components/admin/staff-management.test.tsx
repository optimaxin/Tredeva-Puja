import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as StaffModule from "@/lib/api/admin-staff";
import type { StaffMember } from "@/lib/api/admin-staff";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";

const api = vi.hoisted(() => ({
  list: vi.fn(),
  create: vi.fn(),
  setPermissions: vi.fn(),
  remove: vi.fn(),
}));
vi.mock("@/lib/api/admin-staff", async (importOriginal) => ({
  ...(await importOriginal<typeof StaffModule>()),
  adminStaffApi: api,
}));

import { StaffManagement } from "./staff-management";

const member = (over: Partial<StaffMember> = {}): StaffMember => ({
  userId: "u1",
  displayName: "Asha Verma",
  email: "a***@x.in",
  permissions: ["pandits.view", "pandits.review"],
  createdAt: "2026-11-20T05:00:00Z",
  updatedAt: "2026-11-20T05:00:00Z",
  ...over,
});

const apiError = (code: string, status = 409) =>
  new IdentityApiError({ status, code: code as never, message: code });

beforeEach(() => {
  vi.clearAllMocks();
  api.list.mockResolvedValue({ items: [member()], nextCursor: null });
});

async function openAdd(user: ReturnType<typeof userEvent.setup>) {
  await screen.findByText("Asha Verma");
  await user.click(screen.getByRole("button", { name: /Add staff/ }));
  return screen.findByRole("dialog");
}

describe("StaffManagement list", () => {
  it("shows each person with their features as chips", async () => {
    renderWithIntl(<StaffManagement />);
    const card = await screen.findByTestId("staff-u1");
    expect(within(card).getByText("Asha Verma")).toBeInTheDocument();
    expect(within(card).getByText("See pandit applications")).toBeInTheDocument();
    expect(within(card).getByText("Review applications")).toBeInTheDocument();
    expect(within(card).queryByText("Approve pandits")).not.toBeInTheDocument();
  });

  it("says so when someone has no features yet", async () => {
    api.list.mockResolvedValue({
      items: [member({ permissions: [] })],
      nextCursor: null,
    });
    renderWithIntl(<StaffManagement />);
    expect(await screen.findByText("No features turned on yet.")).toBeInTheDocument();
  });

  it("shows an empty state", async () => {
    api.list.mockResolvedValue({ items: [], nextCursor: null });
    renderWithIntl(<StaffManagement />);
    expect(await screen.findByText(/No staff yet/)).toBeInTheDocument();
  });

  it("shows the error with a retry", async () => {
    api.list.mockRejectedValueOnce(apiError("SERVER_ERROR", 500));
    const user = userEvent.setup();
    renderWithIntl(<StaffManagement />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/went wrong/i);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Asha Verma")).toBeInTheDocument();
  });

  it("loads more with the cursor", async () => {
    api.list
      .mockResolvedValueOnce({ items: [member()], nextCursor: "c2" })
      .mockResolvedValueOnce({
        items: [member({ userId: "u2", displayName: "Ravi" })],
        nextCursor: null,
      });
    const user = userEvent.setup();
    renderWithIntl(<StaffManagement />);
    await screen.findByText("Asha Verma");
    await user.click(screen.getByRole("button", { name: "Load more" }));
    expect(await screen.findByText("Ravi")).toBeInTheDocument();
    expect(api.list).toHaveBeenLastCalledWith({ cursor: "c2", limit: 50 });
    expect(screen.queryByRole("button", { name: "Load more" })).not.toBeInTheDocument();
  });
});

describe("Add staff dialog", () => {
  it("validates the email and needs at least one feature, sending nothing", async () => {
    const user = userEvent.setup();
    renderWithIntl(<StaffManagement />);
    const dialog = await openAdd(user);
    await user.click(within(dialog).getByRole("button", { name: "Add to staff" }));
    expect(within(dialog).getByText("Enter their email address.")).toBeInTheDocument();
    expect(within(dialog).getByText("Tick at least one feature.")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText(/Email address/), "not-an-email");
    await user.click(within(dialog).getByRole("button", { name: "Add to staff" }));
    expect(within(dialog).getByText("Enter a valid email address.")).toBeInTheDocument();
    expect(api.create).not.toHaveBeenCalled();
  });

  it("ticking a pandit feature switches on 'see applications' and locks it", async () => {
    const user = userEvent.setup();
    renderWithIntl(<StaffManagement />);
    const dialog = await openAdd(user);
    const view = within(dialog).getByRole("checkbox", {
      name: /See pandit applications/,
    });
    const approve = within(dialog).getByRole("checkbox", { name: /Approve pandits/ });
    expect(view).not.toBeChecked();
    await user.click(approve);
    expect(approve).toBeChecked();
    expect(view).toBeChecked();
    expect(view).toBeDisabled();
    // Unticking the dependent feature releases the lock.
    await user.click(approve);
    expect(view).toBeEnabled();
  });

  it("creates the staff member with the ticked features, then lists them", async () => {
    api.create.mockResolvedValue(
      member({
        userId: "u9",
        displayName: "Meera",
        permissions: ["pandits.view", "pandits.approve", "users.view"],
      }),
    );
    const user = userEvent.setup();
    renderWithIntl(<StaffManagement />);
    const dialog = await openAdd(user);
    await user.type(within(dialog).getByLabelText(/Email address/), "meera@example.in");
    await user.click(within(dialog).getByRole("checkbox", { name: /Approve pandits/ }));
    await user.click(within(dialog).getByRole("checkbox", { name: /See the user list/ }));
    await user.click(within(dialog).getByRole("button", { name: "Add to staff" }));
    await waitFor(() =>
      expect(api.create).toHaveBeenCalledWith({
        email: "meera@example.in",
        permissions: ["pandits.view", "pandits.approve", "users.view"],
      }),
    );
    expect(await screen.findByText("Meera was added to the staff.")).toBeInTheDocument();
    expect(screen.getByTestId("staff-u9")).toBeInTheDocument();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it.each([
    ["USER_NOT_FOUND", 404, /no account with that email yet/i],
    ["ALREADY_STAFF", 409, /already on the staff/i],
    ["ALREADY_ADMIN", 409, /Admins already have every feature/],
  ])(
    "explains %s in plain words and keeps the form open",
    async (code, status, message) => {
      api.create.mockRejectedValue(apiError(code, status));
      const user = userEvent.setup();
      renderWithIntl(<StaffManagement />);
      const dialog = await openAdd(user);
      await user.type(within(dialog).getByLabelText(/Email address/), "x@example.in");
      await user.click(
        within(dialog).getByRole("checkbox", { name: /See the user list/ }),
      );
      await user.click(within(dialog).getByRole("button", { name: "Add to staff" }));
      expect(await within(dialog).findByText(message)).toBeInTheDocument();
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    },
  );
});

describe("Edit access and remove", () => {
  it("saves the whole new set and updates the chips", async () => {
    api.setPermissions.mockResolvedValue(
      member({ permissions: ["pandits.view", "pandits.review", "training.manage"] }),
    );
    const user = userEvent.setup();
    renderWithIntl(<StaffManagement />);
    await screen.findByText("Asha Verma");
    await user.click(screen.getByRole("button", { name: /Edit access/ }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByRole("checkbox", { name: /Review applications/ }),
    ).toBeChecked();
    await user.click(
      within(dialog).getByRole("checkbox", { name: /Manage training content/ }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Save access" }));
    await waitFor(() =>
      expect(api.setPermissions).toHaveBeenCalledWith("u1", [
        "pandits.view",
        "pandits.review",
        "training.manage",
      ]),
    );
    const card = await screen.findByTestId("staff-u1");
    expect(within(card).getByText("Manage training content")).toBeInTheDocument();
  });

  it("does not call the API when nothing changed", async () => {
    const user = userEvent.setup();
    renderWithIntl(<StaffManagement />);
    await screen.findByText("Asha Verma");
    await user.click(screen.getByRole("button", { name: /Edit access/ }));
    const dialog = await screen.findByRole("dialog");
    await user.click(within(dialog).getByRole("button", { name: "Save access" }));
    expect(api.setPermissions).not.toHaveBeenCalled();
  });

  it("can clear every feature (parks the person with no access)", async () => {
    api.setPermissions.mockResolvedValue(member({ permissions: [] }));
    const user = userEvent.setup();
    renderWithIntl(<StaffManagement />);
    await screen.findByText("Asha Verma");
    await user.click(screen.getByRole("button", { name: /Edit access/ }));
    const dialog = await screen.findByRole("dialog");
    // Unticking 'see applications' also unticks the dependent feature.
    await user.click(
      within(dialog).getByRole("checkbox", { name: /Review applications/ }),
    );
    await user.click(
      within(dialog).getByRole("checkbox", { name: /See pandit applications/ }),
    );
    await user.click(within(dialog).getByRole("button", { name: "Save access" }));
    await waitFor(() => expect(api.setPermissions).toHaveBeenCalledWith("u1", []));
  });

  it("asks before removing, then removes", async () => {
    api.remove.mockResolvedValue(undefined);
    const user = userEvent.setup();
    renderWithIntl(<StaffManagement />);
    const card = await screen.findByTestId("staff-u1");
    await user.click(within(card).getByRole("button", { name: /Remove/ }));
    expect(api.remove).not.toHaveBeenCalled();
    expect(within(card).getByText("Remove Asha Verma from staff?")).toBeInTheDocument();
    await user.click(within(card).getByRole("button", { name: "Yes, remove" }));
    await waitFor(() => expect(api.remove).toHaveBeenCalledWith("u1"));
    expect(
      await screen.findByText("Asha Verma was removed from the staff."),
    ).toBeInTheDocument();
    expect(screen.queryByTestId("staff-u1")).not.toBeInTheDocument();
  });

  it("cancel keeps the person", async () => {
    const user = userEvent.setup();
    renderWithIntl(<StaffManagement />);
    const card = await screen.findByTestId("staff-u1");
    await user.click(within(card).getByRole("button", { name: /Remove/ }));
    await user.click(within(card).getByRole("button", { name: "Cancel" }));
    expect(api.remove).not.toHaveBeenCalled();
    expect(screen.getByTestId("staff-u1")).toBeInTheDocument();
  });

  it("shows a failed removal and keeps the person", async () => {
    api.remove.mockRejectedValue(apiError("STAFF_NOT_FOUND", 404));
    const user = userEvent.setup();
    renderWithIntl(<StaffManagement />);
    const card = await screen.findByTestId("staff-u1");
    await user.click(within(card).getByRole("button", { name: /Remove/ }));
    await user.click(within(card).getByRole("button", { name: "Yes, remove" }));
    expect(
      await within(card).findByText("That staff member no longer exists."),
    ).toBeInTheDocument();
    expect(screen.getByTestId("staff-u1")).toBeInTheDocument();
  });
});

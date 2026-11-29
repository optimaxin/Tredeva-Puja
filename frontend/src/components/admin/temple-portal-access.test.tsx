import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import type { AdminPortalUser } from "@/lib/temple-portal/types";
import { renderWithIntl } from "@/test/intl";
import { TemplePortalAccess } from "./temple-portal-access";

const user = (over: Partial<AdminPortalUser> = {}): AdminPortalUser => ({
  userId: "u1",
  displayName: "Asha",
  loginEmail: "a***@temple.example",
  portalRole: "manager",
  status: "active",
  lastSeenAt: null,
  mustChangePassword: true,
  createdAt: "2026-11-20T05:00:00.000Z",
  ...over,
});

function setup(users = [user()]) {
  const api = {
    users: {
      list: vi.fn().mockResolvedValue(users),
      issue: vi.fn().mockResolvedValue({
        userId: "u2",
        loginEmail: "new@temple.example",
        temporaryPassword: "Tmp-Secret-4242",
        loginUrl: "https://x.example/en/temple-portal/sign-in",
      }),
      resetPassword: vi
        .fn()
        .mockResolvedValue({ temporaryPassword: "Reset-Secret-9191" }),
      disable: vi.fn().mockResolvedValue(undefined),
      enable: vi.fn().mockResolvedValue(undefined),
      update: vi.fn().mockResolvedValue(undefined),
    },
  };
  renderWithIntl(
    <TemplePortalAccess templeId="t1" templeName="Kashi Temple" api={api as never} />,
  );
  return api;
}

const clipboard = () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  return writeText;
};

describe("TemplePortalAccess", () => {
  it("lists the logins with a masked email, role, status and the password flag; no password anywhere", async () => {
    setup([
      user(),
      user({
        userId: "u3",
        displayName: "Ravi",
        status: "disabled",
        mustChangePassword: false,
        lastSeenAt: "2026-11-25T05:00:00.000Z",
      }),
    ]);
    const a = await screen.findByTestId("portal-user-u1");
    expect(a).toHaveTextContent("Asha");
    expect(a).toHaveTextContent("a***@temple.example");
    expect(a).toHaveTextContent("Manager");
    expect(a).toHaveTextContent("Has not set own password yet");
    expect(a).toHaveTextContent("Has not signed in yet");
    expect(screen.getByTestId("portal-user-u3")).toHaveTextContent("Disabled");
    expect(screen.getByTestId("portal-user-u3")).toHaveTextContent(/Last seen/);
    expect(document.body.textContent).not.toMatch(/Secret/);
  });

  it("issues credentials: shows the password ONCE with a strong warning, copy buttons, and a message to hand over", async () => {
    const api = setup([]);
    const writeText = clipboard();
    await userEvent.click(
      await screen.findByRole("button", { name: "Issue credentials" }),
    );
    const form = await screen.findByRole("dialog");
    expect(within(form).getByText(/shown only once/)).toBeInTheDocument();
    await userEvent.type(
      within(form).getByLabelText(/Login email/),
      "new@temple.example",
    );
    await userEvent.type(within(form).getByLabelText(/Person’s name/), "Neha");
    await userEvent.selectOptions(within(form).getByLabelText("Role"), "viewer");
    await userEvent.click(
      within(form).getByRole("button", { name: "Issue credentials" }),
    );
    await waitFor(() =>
      expect(api.users.issue).toHaveBeenCalledWith("t1", {
        loginEmail: "new@temple.example",
        displayName: "Neha",
        portalRole: "viewer",
      }),
    );
    const card = await screen.findByTestId("credentials-card");
    expect(card).toHaveTextContent("This is the only time the password is shown");
    expect(within(card).getByTestId("credentials-email")).toHaveTextContent(
      "new@temple.example",
    );
    // masked until revealed
    expect(within(card).getByTestId("credentials-password")).not.toHaveTextContent(
      "Tmp-Secret-4242",
    );
    await userEvent.click(within(card).getByRole("button", { name: "Show" }));
    expect(within(card).getByTestId("credentials-password")).toHaveTextContent(
      "Tmp-Secret-4242",
    );
    await userEvent.click(within(card).getByRole("button", { name: "Copy password" }));
    expect(writeText).toHaveBeenCalledWith("Tmp-Secret-4242");
    const share = within(card).getByTestId("share-text");
    expect(share).toHaveTextContent("temple portal account for Kashi Temple");
    expect(share).toHaveTextContent("https://x.example/en/temple-portal/sign-in");
    expect(share).toHaveTextContent("Temporary password: Tmp-Secret-4242");
    expect(share).not.toHaveTextContent("pandit");
  });

  it("the dialog cannot be dismissed while the password is on screen, and closing drops it for good", async () => {
    setup([]);
    await userEvent.click(
      await screen.findByRole("button", { name: "Issue credentials" }),
    );
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(
      within(dialog).getByLabelText(/Login email/),
      "new@temple.example",
    );
    await userEvent.type(within(dialog).getByLabelText(/Person’s name/), "Neha");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Issue credentials" }),
    );
    await screen.findByTestId("credentials-card");
    // no close icon, Escape does nothing
    expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(screen.getByTestId("credentials-card")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "I have saved these" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(document.body.textContent).not.toMatch(/Tmp-Secret-4242/);
    // reopening starts from an empty form, not from the old credentials
    await userEvent.click(screen.getByRole("button", { name: "Issue credentials" }));
    const again = await screen.findByRole("dialog");
    expect(within(again).getByLabelText(/Login email/)).toHaveValue("");
    expect(document.body.textContent).not.toMatch(/Tmp-Secret-4242/);
  });

  it("validates the email, the name and a typed temporary password before sending", async () => {
    const api = setup([]);
    await userEvent.click(
      await screen.findByRole("button", { name: "Issue credentials" }),
    );
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("checkbox"));
    await userEvent.type(within(dialog).getByLabelText(/Login email/), "nope");
    await userEvent.type(within(dialog).getByLabelText(/Temporary password/), "short");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Issue credentials" }),
    );
    expect(
      await within(dialog).findByText("Enter a valid email address."),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Enter the person’s name.")).toBeInTheDocument();
    expect(within(dialog).getByText("Use 10 to 64 characters.")).toBeInTheDocument();
    expect(api.users.issue).not.toHaveBeenCalled();
  });

  it("an email already in use is explained without saying whose it is, and nothing is shown", async () => {
    const api = setup([]);
    api.users.issue.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "EMAIL_IN_USE", message: "x" }),
    );
    await userEvent.click(
      await screen.findByRole("button", { name: "Issue credentials" }),
    );
    const dialog = await screen.findByRole("dialog");
    await userEvent.type(
      within(dialog).getByLabelText(/Login email/),
      "new@temple.example",
    );
    await userEvent.type(within(dialog).getByLabelText(/Person’s name/), "Neha");
    await userEvent.click(
      within(dialog).getByRole("button", { name: "Issue credentials" }),
    );
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("already used");
    expect(screen.queryByTestId("credentials-card")).not.toBeInTheDocument();
  });

  it("resets a password after a confirmation, showing the new one once", async () => {
    const api = setup();
    await userEvent.click(await screen.findByRole("button", { name: "Reset password" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/old password stops working/)).toBeInTheDocument();
    expect(api.users.resetPassword).not.toHaveBeenCalled();
    await userEvent.click(within(dialog).getByRole("button", { name: "Reset password" }));
    await waitFor(() => expect(api.users.resetPassword).toHaveBeenCalledWith("t1", "u1"));
    const card = await screen.findByTestId("credentials-card");
    await userEvent.click(within(card).getByRole("button", { name: "Show" }));
    expect(within(card).getByTestId("credentials-password")).toHaveTextContent(
      "Reset-Secret-9191",
    );
    // a reset has no login email to show
    expect(within(card).queryByTestId("credentials-email")).not.toBeInTheDocument();
  });

  it("disables and enables a login, and changes a role", async () => {
    const api = setup([user({ mustChangePassword: false })]);
    const card = await screen.findByTestId("portal-user-u1");
    await userEvent.click(within(card).getByRole("button", { name: "Disable login" }));
    await waitFor(() => expect(api.users.disable).toHaveBeenCalledWith("t1", "u1"));
    expect(await within(card).findByText("The login is disabled.")).toBeInTheDocument();
    await userEvent.selectOptions(within(card).getByLabelText("Role"), "owner");
    await userEvent.click(within(card).getByRole("button", { name: "Save role" }));
    await waitFor(() =>
      expect(api.users.update).toHaveBeenCalledWith("t1", "u1", { portalRole: "owner" }),
    );
  });

  it("a disabled login offers Enable and cannot be reset", async () => {
    const api = setup([user({ status: "disabled" })]);
    const card = await screen.findByTestId("portal-user-u1");
    expect(within(card).getByRole("button", { name: "Reset password" })).toBeDisabled();
    await userEvent.click(within(card).getByRole("button", { name: "Enable login" }));
    await waitFor(() => expect(api.users.enable).toHaveBeenCalledWith("t1", "u1"));
  });

  it("says so when the temple has no logins yet", async () => {
    setup([]);
    expect(
      await screen.findByText("No one at this temple has a login yet."),
    ).toBeInTheDocument();
  });
});

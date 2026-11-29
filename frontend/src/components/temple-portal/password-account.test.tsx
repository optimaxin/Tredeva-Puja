import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { makeApi, renderPortal } from "@/test/temple-portal";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({
  replace: vi.fn(),
  changePassword: vi.fn(),
  markPasswordChanged: vi.fn(),
  setMe: vi.fn(),
  signOut: vi.fn(async () => {}),
  me: { id: "u1", displayName: "Asha", mustChangePassword: true } as {
    id: string;
    displayName: string;
    mustChangePassword: boolean;
  },
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: h.replace, push: vi.fn() }),
  usePathname: () => "/temple-portal/change-password",
  Link: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/session", () => ({
  useSession: () => ({ me: h.me, setMe: h.setMe, signOut: h.signOut }),
}));
vi.mock("@/lib/firebase/sign-in", () => ({ changePassword: h.changePassword }));
vi.mock("@/lib/api/identity", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  identityApi: { markPasswordChanged: h.markPasswordChanged },
}));
vi.mock("@/lib/api/notifications", () => ({ notificationsApi: {} }));
vi.mock("@/lib/push/register", () => ({ unregisterPush: vi.fn(async () => {}) }));

import { AccountView } from "./account-view";
import { TempleChangePassword } from "./change-password";

beforeEach(() => {
  h.replace.mockReset();
  h.changePassword.mockReset().mockResolvedValue(undefined);
  h.markPasswordChanged
    .mockReset()
    .mockResolvedValue({ ...h.me, mustChangePassword: false });
  h.setMe.mockReset();
  h.me = { id: "u1", displayName: "Asha", mustChangePassword: true };
});

async function fill(
  user: ReturnType<typeof userEvent.setup>,
  next = "Brand-new-pass-77",
) {
  await user.type(screen.getByLabelText(/^current password/i), "Temp-Pass-123");
  await user.type(screen.getByLabelText(/^new password/i), next);
  await user.type(screen.getByLabelText(/^confirm new password/i), next);
}

describe("forced password change", () => {
  it("changes it in Firebase, clears the flag on the API, then goes to the dashboard", async () => {
    const user = userEvent.setup();
    renderWithIntl(<TempleChangePassword />);
    expect(screen.getByText(/signed in with a temporary password/)).toBeInTheDocument();
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Change password" }));
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/temple-portal"));
    expect(h.changePassword).toHaveBeenCalledWith("Temp-Pass-123", "Brand-new-pass-77");
    expect(h.markPasswordChanged).toHaveBeenCalledTimes(1);
    expect(h.setMe).toHaveBeenCalled();
  });

  it("refuses a weak, short or mismatched password before calling Firebase", async () => {
    const user = userEvent.setup();
    renderWithIntl(<TempleChangePassword />);
    await user.type(screen.getByLabelText(/^current password/i), "Temp-Pass-123");
    await user.type(screen.getByLabelText(/^new password/i), "short");
    await user.type(screen.getByLabelText(/^confirm new password/i), "other");
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText("Use at least 10 characters.")).toBeInTheDocument();
    expect(screen.getByText("The passwords don’t match.")).toBeInTheDocument();
    expect(h.changePassword).not.toHaveBeenCalled();
  });

  it("if only the API step fails, the retry does not change the password a second time", async () => {
    const user = userEvent.setup();
    h.markPasswordChanged.mockRejectedValueOnce(new Error("net"));
    renderWithIntl(<TempleChangePassword />);
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Change password" }));
    await user.click(await screen.findByRole("button", { name: "Finish setup" }));
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/temple-portal"));
    expect(h.changePassword).toHaveBeenCalledTimes(1);
    expect(h.markPasswordChanged).toHaveBeenCalledTimes(2);
  });
});

describe("AccountView", () => {
  it("shows who is signed in for which temple, the role in words, and the commission term", async () => {
    h.me = { id: "u1", displayName: "Asha", mustChangePassword: false };
    renderPortal(<AccountView />, { api: makeApi(), role: "viewer" });
    expect(screen.getByText("Kashi Temple, Varanasi")).toBeInTheDocument();
    expect(
      screen.getByText(/As a viewer you can see everything but cannot change anything/),
    ).toBeInTheDocument();
    expect(screen.getByText("10%")).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Password" })).toBeInTheDocument();
  });
  it("a voluntary password change shows a confirmation and does not touch the API flag", async () => {
    h.me = { id: "u1", displayName: "Asha", mustChangePassword: false };
    const user = userEvent.setup();
    renderPortal(<AccountView />, { api: makeApi() });
    await fill(user);
    await user.click(screen.getByRole("button", { name: "Change password" }));
    expect(await screen.findByText("Your password was changed.")).toBeInTheDocument();
    expect(h.markPasswordChanged).not.toHaveBeenCalled();
    expect(h.replace).not.toHaveBeenCalled();
  });
  it("signs out", async () => {
    h.me = { id: "u1", displayName: "Asha", mustChangePassword: false };
    renderPortal(<AccountView />, { api: makeApi() });
    await userEvent.click(screen.getAllByRole("button", { name: "Sign out" })[0]!);
    await waitFor(() => expect(h.signOut).toHaveBeenCalled());
  });
});

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as IdentityModule from "@/lib/api/identity";
import { IdentityApiError, type Me } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({
  replace: vi.fn(),
  updateMe: vi.fn(),
  setMe: vi.fn(),
  signOut: vi.fn(async () => {}),
  me: null as unknown,
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: h.replace }),
  usePathname: () => "/account",
  Link: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock("@/lib/api/identity", async (importOriginal) => ({
  ...(await importOriginal<typeof IdentityModule>()),
  identityApi: { updateMe: h.updateMe },
}));
vi.mock("@/lib/session", () => ({
  useSession: () => ({ me: h.me, setMe: h.setMe, signOut: h.signOut }),
}));

import { ProfileForm } from "./profile-form";

const me: Me = {
  id: "u1",
  firebaseUid: "uid-1",
  displayName: "Asha",
  email: "asha@example.test",
  phone: "+919876543210",
  photoUrl: null,
  locale: "en",
  roles: ["customer", "pandit"],
  createdAt: "2026-11-23T00:00:00Z",
};

beforeEach(() => {
  h.me = me;
  h.replace.mockReset();
  h.setMe.mockReset();
  h.updateMe.mockReset().mockResolvedValue({ ...me, displayName: "Asha K" });
});

describe("ProfileForm", () => {
  it("shows email and phone as read-only text, and the roles", () => {
    renderWithIntl(<ProfileForm />);
    expect(screen.getByText("asha@example.test")).toBeInTheDocument();
    expect(screen.getByText("+919876543210")).toBeInTheDocument();
    expect(screen.queryByDisplayValue("asha@example.test")).toBeNull(); // not an input
    expect(screen.getByText("Pandit")).toBeInTheDocument();
  });

  it("saves the name and language and updates the session", async () => {
    const user = userEvent.setup();
    renderWithIntl(<ProfileForm />);
    const name = screen.getByLabelText(/^Display name/);
    expect(name).toHaveValue("Asha");
    await user.clear(name);
    await user.type(name, "  Asha K ");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(h.updateMe).toHaveBeenCalledWith({ displayName: "Asha K", locale: "en" }),
    );
    expect(h.setMe).toHaveBeenCalled();
    expect(await screen.findByText("Profile saved.")).toBeInTheDocument();
    expect(h.replace).not.toHaveBeenCalled(); // language unchanged
  });

  it("switches the site language when the preference changes", async () => {
    h.updateMe.mockResolvedValue({ ...me, locale: "hi" });
    const user = userEvent.setup();
    renderWithIntl(<ProfileForm />);
    await user.selectOptions(screen.getByLabelText(/Preferred language/), "hi");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(h.updateMe).toHaveBeenCalledWith({ displayName: "Asha", locale: "hi" }),
    );
    await waitFor(() =>
      expect(h.replace).toHaveBeenCalledWith("/account", { locale: "hi" }),
    );
  });

  it("requires a name and does not call the API", async () => {
    const user = userEvent.setup();
    renderWithIntl(<ProfileForm />);
    await user.clear(screen.getByLabelText(/^Display name/));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Enter your name.")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Display name/)).toHaveFocus();
    expect(h.updateMe).not.toHaveBeenCalled();
  });

  it("limits the name to 80 characters", async () => {
    const user = userEvent.setup();
    renderWithIntl(<ProfileForm />);
    const name = screen.getByLabelText(/^Display name/);
    await user.clear(name);
    await user.click(name);
    await user.paste("x".repeat(81));
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText("Use 80 characters or fewer.")).toBeInTheDocument();
    expect(h.updateMe).not.toHaveBeenCalled();
  });

  it("shows the API error inline and keeps what the user typed", async () => {
    h.updateMe.mockRejectedValue(
      new IdentityApiError({ status: 429, code: "RATE_LIMITED", message: "slow down" }),
    );
    const user = userEvent.setup();
    renderWithIntl(<ProfileForm />);
    const name = screen.getByLabelText(/^Display name/);
    await user.clear(name);
    await user.type(name, "New name");
    await user.click(screen.getByRole("button", { name: "Save changes" }));
    expect(await screen.findByText(/too many requests/i)).toBeInTheDocument();
    expect(name).toHaveValue("New name");
  });

  it("renders a skeleton until the account is loaded", () => {
    h.me = null;
    const { container } = renderWithIntl(<ProfileForm />);
    expect(container.querySelector('[aria-busy="true"]')).not.toBeNull();
    expect(screen.queryByLabelText(/Display name/)).toBeNull();
  });
});

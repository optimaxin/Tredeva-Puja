import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({
  replace: vi.fn(),
  search: "",
  firebaseSignOut: vi.fn(async () => {}),
  auth: { user: null as unknown, loading: false, enabled: true, signOut: vi.fn() },
  session: {
    status: "anonymous" as string,
    establishSession: vi.fn(),
    signOut: vi.fn(),
    refresh: vi.fn(),
    roles: [] as string[],
    me: null,
    error: null,
    signingOut: false,
    setMe: vi.fn(),
  },
  signInWithEmailPassword: vi.fn(),
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: h.replace }),
  usePathname: () => "/pandit/sign-in",
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(h.search),
}));
vi.mock("@/lib/firebase", () => ({ useAuth: () => h.auth }));
vi.mock("@/lib/session", () => ({ useSession: () => h.session }));
vi.mock("@/lib/firebase/sign-in", () => ({
  signInWithEmailPassword: h.signInWithEmailPassword,
}));

import { PanditSignInView } from "./pandit-sign-in-view";

const me = { id: "u1", firebaseUid: "uid-1", roles: ["customer", "pandit"] };

beforeEach(() => {
  h.search = "";
  h.firebaseSignOut = vi.fn(async () => {});
  h.auth = {
    user: null,
    loading: false,
    enabled: true,
    signOut: h.firebaseSignOut,
  };
  h.session.status = "anonymous";
  h.session.establishSession = vi.fn(async () => me);
  h.replace.mockReset();
  h.signInWithEmailPassword.mockReset().mockResolvedValue(undefined);
});

async function submit(
  user: ReturnType<typeof userEvent.setup>,
  email = "ramesh@example.com",
  password = "Temp-Pass-123",
) {
  await user.type(screen.getByLabelText(/^email/i), email);
  await user.type(screen.getByLabelText(/^password/i), password);
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("PanditSignInView", () => {
  it("explains who it is for and offers only email + password", () => {
    renderWithIntl(<PanditSignInView />);
    expect(screen.getByRole("heading", { level: 1, name: "Pandit login" })).toBeVisible();
    expect(
      screen.getByText(/use the email and password your administrator gave you/i),
    ).toBeVisible();
    expect(screen.getByLabelText(/^email/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/^password/i)).toBeInTheDocument();
    // no other sign-in method, and nothing that creates an account
    expect(screen.queryByRole("button", { name: /google/i })).toBeNull();
    expect(screen.queryByRole("button", { name: /send code/i })).toBeNull();
    expect(screen.queryByText(/create (an )?account|sign up|register/i)).toBeNull();
    expect(screen.getByRole("link", { name: "Apply here" })).toHaveAttribute(
      "href",
      "/become-a-pandit",
    );
  });

  it("signs in, sets up the session and goes to the portal", async () => {
    const user = userEvent.setup();
    renderWithIntl(<PanditSignInView />);
    await submit(user);
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/pandit"));
    expect(h.signInWithEmailPassword).toHaveBeenCalledWith(
      "ramesh@example.com",
      "Temp-Pass-123",
    );
    expect(h.session.establishSession).toHaveBeenCalledTimes(1);
    expect(h.firebaseSignOut).not.toHaveBeenCalled();
  });

  it("returns to a safe next path, and ignores an unsafe or looping one", async () => {
    h.search = "next=%2Fpandit%2Ftraining";
    const user = userEvent.setup();
    const first = renderWithIntl(<PanditSignInView />);
    await submit(user);
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/pandit/training"));
    first.unmount();

    for (const bad of [
      "https%3A%2F%2Fevil.test",
      "%2Fpandit%2Fsign-in",
      "%2F%2Fevil.test",
    ]) {
      h.replace.mockReset();
      h.search = `next=${bad}`;
      const view = renderWithIntl(<PanditSignInView />);
      await submit(userEvent.setup());
      await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/pandit"));
      view.unmount();
    }
  });

  it("shows the same message for a wrong password and an unknown email", async () => {
    const messages: string[] = [];
    for (const code of [
      "auth/wrong-password",
      "auth/user-not-found",
      "auth/invalid-credential",
    ]) {
      h.signInWithEmailPassword
        .mockReset()
        .mockRejectedValue(Object.assign(new Error(code), { code }));
      const view = renderWithIntl(<PanditSignInView />);
      await submit(userEvent.setup());
      messages.push((await screen.findByRole("alert")).textContent ?? "");
      view.unmount();
    }
    expect(new Set(messages).size).toBe(1);
    expect(messages[0]).toMatch(/email or password is not correct/i);
    expect(h.session.establishSession).not.toHaveBeenCalled();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("explains too many attempts", async () => {
    h.signInWithEmailPassword.mockRejectedValue(
      Object.assign(new Error("x"), { code: "auth/too-many-requests" }),
    );
    renderWithIntl(<PanditSignInView />);
    await submit(userEvent.setup());
    expect(await screen.findByRole("alert")).toHaveTextContent(/too many/i);
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("PASSWORD_SIGNUP_DISABLED: says there is no account here and signs Firebase out", async () => {
    h.session.establishSession = vi.fn(async () => {
      throw new IdentityApiError({
        status: 403,
        code: "PASSWORD_SIGNUP_DISABLED",
        message: "no account",
      });
    });
    renderWithIntl(<PanditSignInView />);
    await submit(userEvent.setup());
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "This email has no account here. Use the login your administrator gave you.",
    );
    await waitFor(() => expect(h.firebaseSignOut).toHaveBeenCalledTimes(1));
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("any other session failure also signs Firebase out (no half-session) and shows the error", async () => {
    h.session.establishSession = vi.fn(async () => {
      throw new IdentityApiError({ status: 500, code: "UNKNOWN", message: "boom" });
    });
    renderWithIntl(<PanditSignInView />);
    await submit(userEvent.setup());
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    await waitFor(() => expect(h.firebaseSignOut).toHaveBeenCalledTimes(1));
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("validates before calling Firebase", async () => {
    renderWithIntl(<PanditSignInView />);
    await userEvent.setup().click(screen.getByRole("button", { name: "Sign in" }));
    expect(h.signInWithEmailPassword).not.toHaveBeenCalled();
    expect(screen.getByText("Enter your password.")).toBeVisible();
  });

  it("sends someone who is already signed in straight on", async () => {
    h.session.status = "authenticated";
    h.auth.user = { uid: "u" };
    renderWithIntl(<PanditSignInView />);
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/pandit"));
  });

  it("shows the not-available state when Firebase is not configured", () => {
    h.auth = { user: null, loading: false, enabled: false, signOut: h.firebaseSignOut };
    renderWithIntl(<PanditSignInView />);
    expect(screen.getByTestId("sign-in-unavailable")).toBeInTheDocument();
    expect(screen.queryByLabelText(/^password/i)).toBeNull();
  });
});

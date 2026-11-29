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
  usePathname: () => "/temple-portal/sign-in",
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

import { TempleSignInView } from "./temple-sign-in-view";

beforeEach(() => {
  h.search = "";
  h.firebaseSignOut = vi.fn(async () => {});
  h.auth = { user: null, loading: false, enabled: true, signOut: h.firebaseSignOut };
  h.session.status = "anonymous";
  h.session.establishSession = vi.fn(async () => ({ id: "u1", roles: ["temple_admin"] }));
  h.replace.mockReset();
  h.signInWithEmailPassword.mockReset().mockResolvedValue(undefined);
});

async function submit(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText(/^email/i), "asha@temple.example");
  await user.type(screen.getByLabelText(/^password/i), "Temp-Pass-123");
  await user.click(screen.getByRole("button", { name: "Sign in" }));
}

describe("TempleSignInView", () => {
  it("is login only: email and password, no sign-up, no other method", () => {
    renderWithIntl(<TempleSignInView />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Temple portal login" }),
    ).toBeVisible();
    expect(screen.getByText(/cannot be created here/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /google/i })).toBeNull();
    expect(screen.queryByText(/create (an )?account|sign up|register/i)).toBeNull();
  });

  it("signs in, sets up the session and goes to the portal home", async () => {
    renderWithIntl(<TempleSignInView />);
    await submit(userEvent.setup());
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/temple-portal"));
    expect(h.firebaseSignOut).not.toHaveBeenCalled();
  });

  it("returns to a safe next path inside the portal, never to the login page or elsewhere", async () => {
    h.search = "next=%2Ftemple-portal%2Fslots";
    const first = renderWithIntl(<TempleSignInView />);
    await submit(userEvent.setup());
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/temple-portal/slots"));
    first.unmount();
    for (const bad of [
      "%2Ftemple-portal%2Fsign-in",
      "https%3A%2F%2Fevil.test",
      "%2F%2Fevil.test",
    ]) {
      h.replace.mockReset();
      h.search = `next=${bad}`;
      const view = renderWithIntl(<TempleSignInView />);
      await submit(userEvent.setup());
      await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/temple-portal"));
      view.unmount();
    }
  });

  it("leaves no half-session when the API refuses an account it does not know", async () => {
    h.session.establishSession = vi.fn(async () => {
      throw new IdentityApiError({
        status: 403,
        code: "PASSWORD_SIGNUP_DISABLED",
        message: "x",
      });
    });
    renderWithIntl(<TempleSignInView />);
    await submit(userEvent.setup());
    await waitFor(() => expect(h.firebaseSignOut).toHaveBeenCalled());
    expect(h.replace).not.toHaveBeenCalled();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });

  it("an already signed-in visitor goes straight on", async () => {
    h.session.status = "authenticated";
    renderWithIntl(<TempleSignInView />);
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/temple-portal"));
  });

  it("speaks Hindi", () => {
    renderWithIntl(<TempleSignInView />, { locale: "hi" });
    expect(
      screen.getByRole("heading", { level: 1, name: "मंदिर पोर्टल लॉगिन" }),
    ).toBeVisible();
  });
});

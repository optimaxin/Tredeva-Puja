import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({
  replace: vi.fn(),
  pathname: "/account/family",
  auth: { user: null as unknown, loading: false, enabled: true, signOut: vi.fn() },
  session: {
    status: "anonymous" as string,
    roles: [] as string[],
    error: null as unknown,
    signingOut: false,
    refresh: vi.fn(async () => null),
    signOut: vi.fn(async () => {}),
  },
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: h.replace }),
  usePathname: () => h.pathname,
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/firebase", () => ({ useAuth: () => h.auth }));
vi.mock("@/lib/session", () => ({ useSession: () => h.session }));

import { RouteGate } from "./route-gate";

const secret = <p>protected content</p>;

beforeEach(() => {
  h.replace.mockReset();
  h.pathname = "/account/family";
  h.auth = { user: null, loading: false, enabled: true, signOut: vi.fn() };
  h.session.status = "anonymous";
  h.session.roles = [];
  h.session.error = null;
  h.session.signingOut = false;
  h.session.refresh.mockClear();
  window.history.replaceState({}, "", "/en/account/family");
});

const signedIn = (roles: string[]) => {
  h.auth.user = { uid: "u" };
  h.session.status = "authenticated";
  h.session.roles = roles;
};

describe("RouteGate", () => {
  it("redirects signed-out visitors to /sign-in with the page as next, never rendering the content", async () => {
    renderWithIntl(<RouteGate require="signed-in">{secret}</RouteGate>);
    await waitFor(() =>
      expect(h.replace).toHaveBeenCalledWith("/sign-in?next=%2Faccount%2Ffamily"),
    );
    expect(screen.queryByText("protected content")).not.toBeInTheDocument();
  });

  it("sends signed-out visitors of the pandit portal to the pandit login page instead", async () => {
    h.pathname = "/pandit/training";
    window.history.replaceState({}, "", "/en/pandit/training");
    renderWithIntl(
      <RouteGate require="signed-in" signInVariant="pandit">
        {secret}
      </RouteGate>,
    );
    await waitFor(() =>
      expect(h.replace).toHaveBeenCalledWith("/pandit/sign-in?next=%2Fpandit%2Ftraining"),
    );
    expect(h.replace).not.toHaveBeenCalledWith(expect.stringMatching(/^\/sign-in/));
    expect(screen.queryByText("protected content")).not.toBeInTheDocument();
  });

  it("keeps the query string in next", async () => {
    window.history.replaceState({}, "", "/en/account/family?tab=x");
    renderWithIntl(<RouteGate require="signed-in">{secret}</RouteGate>);
    await waitFor(() =>
      expect(h.replace).toHaveBeenCalledWith(
        "/sign-in?next=%2Faccount%2Ffamily%3Ftab%3Dx",
      ),
    );
  });

  it("also redirects when auth is disabled (the sign-in page explains)", async () => {
    h.auth = { user: null, loading: false, enabled: false, signOut: vi.fn() };
    renderWithIntl(<RouteGate require="signed-in">{secret}</RouteGate>);
    await waitFor(() => expect(h.replace).toHaveBeenCalled());
    expect(screen.queryByText("protected content")).not.toBeInTheDocument();
  });

  it("shows a quiet loading state, with no redirect, while auth resolves", () => {
    h.auth = { user: null, loading: true, enabled: true, signOut: vi.fn() };
    renderWithIntl(<RouteGate require="signed-in">{secret}</RouteGate>);
    expect(screen.getByRole("status")).toHaveTextContent("Checking your sign-in");
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("renders the content for a signed-in customer", () => {
    signedIn(["customer"]);
    renderWithIntl(<RouteGate require="signed-in">{secret}</RouteGate>);
    expect(screen.getByText("protected content")).toBeInTheDocument();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("shows the 403 view for a customer on an admin route, with no redirect", () => {
    signedIn(["customer"]);
    h.pathname = "/admin";
    renderWithIntl(<RouteGate require="admin">{secret}</RouteGate>);
    expect(screen.getByTestId("forbidden")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      /don.t have access/i,
    );
    expect(screen.getByRole("link", { name: "Back to home" })).toHaveAttribute(
      "href",
      "/",
    );
    expect(screen.queryByText("protected content")).not.toBeInTheDocument();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("lets admin and super_admin into /admin, pandit into /pandit", () => {
    signedIn(["customer", "super_admin"]);
    const first = renderWithIntl(<RouteGate require="admin">{secret}</RouteGate>);
    expect(screen.getByText("protected content")).toBeInTheDocument();
    first.unmount();

    signedIn(["customer", "pandit"]);
    renderWithIntl(<RouteGate require="pandit">{secret}</RouteGate>);
    expect(screen.getByText("protected content")).toBeInTheDocument();
  });

  it("denies an admin on the pandit route", () => {
    signedIn(["customer", "admin"]);
    renderWithIntl(<RouteGate require="pandit">{secret}</RouteGate>);
    expect(screen.getByTestId("forbidden")).toBeInTheDocument();
  });

  it("the 403 view offers to sign out and use another account", async () => {
    signedIn(["customer"]);
    const user = userEvent.setup();
    renderWithIntl(<RouteGate require="admin">{secret}</RouteGate>);
    await user.click(screen.getByRole("button", { name: /use another account/i }));
    expect(h.session.signOut).toHaveBeenCalled();
  });

  it("shows the translated API error with retry when the account cannot be loaded", async () => {
    h.auth.user = { uid: "u" };
    h.session.status = "error";
    h.session.error = new IdentityApiError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "offline",
    });
    const user = userEvent.setup();
    renderWithIntl(<RouteGate require="signed-in">{secret}</RouteGate>);
    expect(screen.getByRole("alert")).toHaveTextContent(/couldn.t reach the server/i);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(h.session.refresh).toHaveBeenCalled();
    expect(screen.queryByText("protected content")).not.toBeInTheDocument();
  });

  it("does not bounce to sign-in while signing out", () => {
    h.session.signingOut = true;
    renderWithIntl(<RouteGate require="signed-in">{secret}</RouteGate>);
    expect(h.replace).not.toHaveBeenCalled();
  });
});

import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { makeApi, makeMe } from "@/test/temple-portal";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({
  replace: vi.fn(),
  pathname: "/temple-portal",
  api: null as unknown,
  auth: { user: null as unknown, loading: false, enabled: true, signOut: vi.fn() },
  session: {
    status: "anonymous" as string,
    roles: [] as string[],
    me: null as unknown,
    error: null as unknown,
    signingOut: false,
    refresh: vi.fn(async () => null),
    signOut: vi.fn(async () => {}),
    setMe: vi.fn(),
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
vi.mock("@/lib/api/temple-portal", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  get templePortalApi() {
    return h.api;
  },
}));

import { TempleAccessGate } from "./temple-access-gate";
import { useTemplePortal } from "./portal-context";

function Probe() {
  const { me, caps, templeName } = useTemplePortal();
  return (
    <p>
      protected: {templeName} / {me.user.portalRole} / {String(caps.canWriteNow)}
    </p>
  );
}

beforeEach(() => {
  h.replace.mockReset();
  h.pathname = "/temple-portal";
  h.api = makeApi();
  h.auth = { user: null, loading: false, enabled: true, signOut: vi.fn() };
  h.session.status = "anonymous";
  h.session.roles = [];
  h.session.me = null;
  h.session.signingOut = false;
  window.history.replaceState({}, "", "/en/temple-portal");
});

const signedIn = (roles: string[], mustChangePassword = false) => {
  h.auth.user = { uid: "u" };
  h.session.status = "authenticated";
  h.session.roles = roles;
  h.session.me = { id: "u1", mustChangePassword };
};

describe("TempleAccessGate", () => {
  it("sends signed-out visitors to the TEMPLE login with the page as next, never the content", async () => {
    h.pathname = "/temple-portal/slots";
    window.history.replaceState({}, "", "/en/temple-portal/slots");
    renderWithIntl(
      <TempleAccessGate>
        <Probe />
      </TempleAccessGate>,
    );
    await waitFor(() =>
      expect(h.replace).toHaveBeenCalledWith(
        "/temple-portal/sign-in?next=%2Ftemple-portal%2Fslots",
      ),
    );
    expect(screen.queryByText(/protected:/)).not.toBeInTheDocument();
  });

  it("shows customers, pandits and admins the 403 view, not the portal", async () => {
    for (const role of ["customer", "pandit", "admin"]) {
      signedIn([role]);
      const view = renderWithIntl(
        <TempleAccessGate>
          <Probe />
        </TempleAccessGate>,
      );
      expect(await screen.findByTestId("forbidden")).toBeInTheDocument();
      expect(screen.queryByText(/protected:/)).not.toBeInTheDocument();
      view.unmount();
    }
    expect((h.api as ReturnType<typeof makeApi>).me).not.toHaveBeenCalled();
  });

  it("loads the temple from the membership (no id sent) and gives the portal its role and name", async () => {
    signedIn(["temple_admin"]);
    renderWithIntl(
      <TempleAccessGate>
        <Probe />
      </TempleAccessGate>,
    );
    expect(
      await screen.findByText("protected: Kashi Temple / manager / true"),
    ).toBeInTheDocument();
    expect((h.api as ReturnType<typeof makeApi>).me).toHaveBeenCalledWith();
  });

  it("a suspended temple turns writes off for the whole portal", async () => {
    signedIn(["temple_admin"]);
    (h.api as ReturnType<typeof makeApi>).me.mockResolvedValue(
      makeMe("owner", "suspended"),
    );
    renderWithIntl(
      <TempleAccessGate>
        <Probe />
      </TempleAccessGate>,
    );
    expect(
      await screen.findByText("protected: Kashi Temple / owner / false"),
    ).toBeInTheDocument();
  });

  it("explains a role without an active membership (403 TEMPLE_ACCESS_DENIED) instead of a blank page", async () => {
    signedIn(["temple_admin"]);
    (h.api as ReturnType<typeof makeApi>).me.mockRejectedValue(
      new IdentityApiError({ status: 403, code: "TEMPLE_ACCESS_DENIED", message: "x" }),
    );
    renderWithIntl(
      <TempleAccessGate>
        <Probe />
      </TempleAccessGate>,
    );
    const denied = await screen.findByTestId("temple-access-denied");
    expect(denied).toHaveTextContent("This account has no temple access");
    expect(screen.queryByText(/protected:/)).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await waitFor(() => expect(h.session.signOut).toHaveBeenCalled());
  });

  it("another API failure offers a retry", async () => {
    signedIn(["temple_admin"]);
    const api = h.api as ReturnType<typeof makeApi>;
    api.me
      .mockRejectedValueOnce(
        new IdentityApiError({ status: 500, code: "SERVER_ERROR", message: "x" }),
      )
      .mockResolvedValue(makeMe());
    renderWithIntl(
      <TempleAccessGate>
        <Probe />
      </TempleAccessGate>,
    );
    await userEvent.click(await screen.findByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/protected:/)).toBeInTheDocument();
  });

  it("forces the password change first: redirects from anywhere and never loads the temple", async () => {
    signedIn(["temple_admin"], true);
    h.pathname = "/temple-portal/chadawa";
    renderWithIntl(
      <TempleAccessGate>
        <Probe />
      </TempleAccessGate>,
    );
    await waitFor(() =>
      expect(h.replace).toHaveBeenCalledWith("/temple-portal/change-password"),
    );
    expect(screen.queryByText(/protected:/)).not.toBeInTheDocument();
    expect((h.api as ReturnType<typeof makeApi>).me).not.toHaveBeenCalled();
  });

  it("on the password page it renders without calling /temple/me (the API would answer PASSWORD_CHANGE_REQUIRED)", async () => {
    signedIn(["temple_admin"], true);
    h.pathname = "/temple-portal/change-password";
    renderWithIntl(
      <TempleAccessGate>
        <p>password page</p>
      </TempleAccessGate>,
    );
    expect(await screen.findByText("password page")).toBeInTheDocument();
    expect(h.replace).not.toHaveBeenCalled();
    expect((h.api as ReturnType<typeof makeApi>).me).not.toHaveBeenCalled();
  });

  it("without Firebase configured nobody can sign in, and the portal says so", () => {
    h.auth = { user: null, loading: false, enabled: false, signOut: vi.fn() };
    renderWithIntl(
      <TempleAccessGate>
        <Probe />
      </TempleAccessGate>,
    );
    expect(screen.getByTestId("sign-in-unavailable")).toBeInTheDocument();
  });
});

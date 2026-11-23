import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IdentityApi, Me } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({
  replace: vi.fn(),
  auth: {
    user: null as unknown,
    loading: false,
    enabled: true,
    signOut: vi.fn(async () => {}),
    getIdToken: vi.fn(async () => "token"),
  },
  startPhoneLink: vi.fn(),
  confirm: vi.fn(),
  dispose: vi.fn(),
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: h.replace }),
  usePathname: () => "/pujas/satyanarayan/book",
  Link: ({ href, children, ...rest }: { href: string; children: ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/lib/firebase", () => ({ useAuth: () => h.auth }));
vi.mock("@/lib/firebase/sign-in", () => ({ startPhoneLink: h.startPhoneLink }));

import { SessionProvider } from "@/lib/session";
import { PhoneGate } from "./phone-gate";

const baseMe: Me = {
  id: "u1",
  firebaseUid: "uid-1",
  displayName: "Asha",
  email: "asha@example.test",
  phone: null,
  photoUrl: null,
  locale: "en",
  roles: ["customer"],
  permissions: [],
  phoneVerified: false,
  phoneVerifiedAt: null,
  mustChangePassword: false,
  createdAt: "2026-11-23T00:00:00Z",
};
const verifiedMe: Me = {
  ...baseMe,
  phone: "+919876543210",
  phoneVerified: true,
  phoneVerifiedAt: "2026-11-23T01:00:00Z",
};

function makeApi(me: Me, verified: Me = verifiedMe) {
  return {
    getMe: vi.fn(async () => me),
    createSession: vi.fn(async () => me),
    verifyPhone: vi.fn(async () => verified),
  } as unknown as IdentityApi & {
    getMe: ReturnType<typeof vi.fn>;
    createSession: ReturnType<typeof vi.fn>;
    verifyPhone: ReturnType<typeof vi.fn>;
  };
}

function renderGate(api: IdentityApi) {
  return renderWithIntl(
    <SessionProvider api={api}>
      <PhoneGate>
        <p>booking content</p>
      </PhoneGate>
    </SessionProvider>,
  );
}

const signIn = () => {
  h.auth.user = { uid: "uid-1" };
};

beforeEach(() => {
  h.replace.mockReset();
  h.auth.user = null;
  h.auth.loading = false;
  h.auth.enabled = true;
  h.confirm.mockReset().mockResolvedValue(undefined);
  h.dispose.mockReset();
  h.startPhoneLink
    .mockReset()
    .mockResolvedValue({ confirm: h.confirm, dispose: h.dispose });
  window.history.replaceState({}, "", "/en/pujas/satyanarayan/book");
});

describe("PhoneGate", () => {
  it("redirects an anonymous visitor to /sign-in with the page as next, showing nothing", async () => {
    const api = makeApi(baseMe);
    renderGate(api);
    await waitFor(() =>
      expect(h.replace).toHaveBeenCalledWith(
        "/sign-in?next=%2Fpujas%2Fsatyanarayan%2Fbook",
      ),
    );
    expect(screen.queryByText("booking content")).not.toBeInTheDocument();
    expect(screen.queryByTestId("phone-gate")).not.toBeInTheDocument();
    expect(api.getMe).not.toHaveBeenCalled();
  });

  it("shows a quiet loading status, no redirect and no content, while auth resolves", () => {
    h.auth.loading = true;
    renderGate(makeApi(baseMe));
    expect(screen.getByRole("status")).toHaveTextContent("Checking your sign-in");
    expect(h.replace).not.toHaveBeenCalled();
    expect(screen.queryByText("booking content")).not.toBeInTheDocument();
  });

  it("shows the loading state while the account loads, then the children for a verified user", async () => {
    signIn();
    const api = makeApi(verifiedMe);
    renderGate(api);
    expect(screen.getByRole("status")).toHaveTextContent("Checking your sign-in");
    expect(screen.queryByText("booking content")).not.toBeInTheDocument();
    expect(await screen.findByText("booking content")).toBeInTheDocument();
  });

  it("renders the children for a verified user with NO verification UI and no verifyPhone call", async () => {
    signIn();
    const api = makeApi(verifiedMe);
    renderGate(api);
    expect(await screen.findByText("booking content")).toBeInTheDocument();
    expect(screen.queryByTestId("phone-gate")).not.toBeInTheDocument();
    expect(screen.queryByText(/verify your phone number/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/mobile number/i)).not.toBeInTheDocument();
    expect(api.verifyPhone).not.toHaveBeenCalled();
    expect(api.createSession).not.toHaveBeenCalled();
    expect(api.getMe).toHaveBeenCalledTimes(1); // the session load only: no extra requests
    expect(h.startPhoneLink).not.toHaveBeenCalled();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("shows the verification card, not the children, for an unverified user", async () => {
    signIn();
    renderGate(makeApi(baseMe));
    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Verify your phone number to book",
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/may call you to coordinate the puja/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/mobile number/i)).toBeInTheDocument();
    expect(screen.queryByText("booking content")).not.toBeInTheDocument();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("after a successful verification (link, then POST /me/phone/verify) shows the children", async () => {
    signIn();
    const api = makeApi(baseMe);
    const user = userEvent.setup();
    renderGate(api);

    await user.type(await screen.findByLabelText(/mobile number/i), "98765 43210");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    await user.type(await screen.findByLabelText(/6-digit code/i), "123456");
    await user.click(screen.getByRole("button", { name: "Verify number" }));

    expect(await screen.findByText("booking content")).toBeInTheDocument();
    expect(h.startPhoneLink.mock.calls[0][0]).toBe("+919876543210");
    expect(h.confirm).toHaveBeenCalledWith("123456");
    expect(api.verifyPhone).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("phone-gate")).not.toBeInTheDocument();
  });

  it("keeps the verification card and shows the error when the number belongs to another account", async () => {
    signIn();
    h.startPhoneLink.mockRejectedValue({ code: "auth/credential-already-in-use" });
    const api = makeApi(baseMe);
    const user = userEvent.setup();
    renderGate(api);
    await user.type(await screen.findByLabelText(/mobile number/i), "98765 43210");
    await user.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /belongs to another account/i,
    );
    expect(screen.queryByText("booking content")).not.toBeInTheDocument();
    expect(api.verifyPhone).not.toHaveBeenCalled();
  });

  it("shows the existing 'not available' state when Firebase auth is not configured", () => {
    h.auth.enabled = false;
    renderGate(makeApi(baseMe));
    expect(screen.getByTestId("sign-in-unavailable")).toBeInTheDocument();
    expect(screen.queryByText("booking content")).not.toBeInTheDocument();
    expect(h.replace).not.toHaveBeenCalled();
  });

  it("shows the API error with retry when the account cannot be loaded", async () => {
    signIn();
    const api = makeApi(baseMe);
    api.getMe.mockRejectedValue({ name: "x" });
    renderGate(api);
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryByText("booking content")).not.toBeInTheDocument();
    expect(screen.queryByTestId("phone-gate")).not.toBeInTheDocument();
  });
});

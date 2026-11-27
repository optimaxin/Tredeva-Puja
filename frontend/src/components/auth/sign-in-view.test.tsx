import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({
  replace: vi.fn(),
  search: "",
  auth: {
    user: null as unknown,
    loading: false,
    enabled: true,
    signOut: vi.fn(async () => {}),
  },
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
  confirm: vi.fn(),
  dispose: vi.fn(),
  startPhoneSignIn: vi.fn(),
  signInWithGoogle: vi.fn(),
  signInWithApple: vi.fn(),
  apple: false,
}));

vi.mock("@/i18n/navigation", () => ({
  useRouter: () => ({ replace: h.replace }),
  usePathname: () => "/sign-in",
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
  startPhoneSignIn: h.startPhoneSignIn,
  signInWithGoogle: h.signInWithGoogle,
  signInWithApple: h.signInWithApple,
  isAppleSignInEnabled: () => h.apple,
  isEmailSignInLink: vi.fn(async () => false),
  getStoredSignInEmail: vi.fn(() => null),
  completeEmailSignIn: vi.fn(),
  sendEmailSignInLink: vi.fn(async () => {}),
}));

import { SignInView } from "./sign-in-view";

const me = { id: "u1", firebaseUid: "uid-1", roles: ["customer"] };

beforeEach(() => {
  h.search = "";
  h.apple = false;
  h.auth = { user: null, loading: false, enabled: true, signOut: vi.fn(async () => {}) };
  h.session.status = "anonymous";
  h.session.establishSession = vi.fn(async () => me);
  h.replace.mockReset();
  h.confirm.mockReset().mockResolvedValue(undefined);
  h.dispose.mockReset();
  h.startPhoneSignIn
    .mockReset()
    .mockResolvedValue({ confirm: h.confirm, dispose: h.dispose });
  h.signInWithGoogle.mockReset().mockResolvedValue(undefined);
  h.signInWithApple.mockReset().mockResolvedValue(undefined);
});
afterEach(() => vi.useRealTimers());

async function sendCode(user: ReturnType<typeof userEvent.setup>, phone = "98765 43210") {
  await user.type(screen.getByLabelText(/mobile number/i), phone);
  await user.click(screen.getByRole("button", { name: "Send code" }));
}

describe("SignInView: customer card", () => {
  it("offers phone, Google and the email link, but no email + password sign-in", () => {
    renderWithIntl(<SignInView />);
    expect(screen.getByRole("button", { name: "Send code" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /google/i })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /email link/i })).toBeInTheDocument();
    expect(screen.queryByText(/email and password/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/^password/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /email and password/i })).toBeNull();
  });
});

describe("SignInView with auth disabled", () => {
  it("shows the not-available state and no sign-in controls", () => {
    h.auth = {
      user: null,
      loading: false,
      enabled: false,
      signOut: vi.fn(async () => {}),
    };
    renderWithIntl(<SignInView />);
    expect(screen.getByTestId("sign-in-unavailable")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        level: 1,
        name: /isn.t available in this environment/i,
      }),
    ).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Back to home" })).toHaveAttribute(
      "href",
      "/",
    );
    expect(screen.queryByLabelText(/mobile number/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /google/i })).not.toBeInTheDocument();
    expect(h.startPhoneSignIn).not.toHaveBeenCalled();
  });

  it("is also localised in Hindi", () => {
    h.auth = {
      user: null,
      loading: false,
      enabled: false,
      signOut: vi.fn(async () => {}),
    };
    renderWithIntl(<SignInView />, { locale: "hi" });
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "साइन इन उपलब्ध नहीं",
    );
  });
});

describe("SignInView phone flow", () => {
  it("normalises the number, moves to the code step, then signs in and redirects", async () => {
    const user = userEvent.setup();
    renderWithIntl(<SignInView />);
    expect(
      screen.getByRole("heading", { level: 1, name: "Sign in" }),
    ).toBeInTheDocument();

    await sendCode(user);
    expect(h.startPhoneSignIn).toHaveBeenCalledTimes(1);
    expect(h.startPhoneSignIn.mock.calls[0][0]).toBe("+919876543210");
    expect(h.startPhoneSignIn.mock.calls[0][2]).toBe("en");

    // Step 2: code field is focused, the number is masked, resend is on a timer.
    const code = await screen.findByLabelText(/6-digit code/i);
    expect(code).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("+91 98••• ••210");
    expect(screen.getByRole("button", { name: /resend code in 30s/i })).toBeDisabled();
    expect(screen.queryByLabelText(/mobile number/i)).not.toBeInTheDocument();

    await user.type(code, "123456");
    await user.click(screen.getByRole("button", { name: "Verify and continue" }));

    await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/account"));
    expect(h.confirm).toHaveBeenCalledWith("123456");
    // POST /auth/session (via establishSession) happens after Firebase confirms, before redirect.
    expect(h.session.establishSession).toHaveBeenCalledTimes(1);
    expect(h.confirm.mock.invocationCallOrder[0]).toBeLessThan(
      (h.session.establishSession as ReturnType<typeof vi.fn>).mock
        .invocationCallOrder[0],
    );
    expect(
      (h.session.establishSession as ReturnType<typeof vi.fn>).mock
        .invocationCallOrder[0],
    ).toBeLessThan(h.replace.mock.invocationCallOrder[0]);
  });

  it("shows a clear error for an invalid number and does not call Firebase", async () => {
    const user = userEvent.setup();
    renderWithIntl(<SignInView />);
    await sendCode(user, "12345");
    expect(await screen.findByRole("alert")).toHaveTextContent(/doesn.t look right/i);
    expect(screen.getByLabelText(/mobile number/i)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(h.startPhoneSignIn).not.toHaveBeenCalled();
  });

  it("asks for a number when it is empty", async () => {
    const user = userEvent.setup();
    renderWithIntl(<SignInView />);
    await user.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /enter your mobile number/i,
    );
  });

  it("maps Firebase errors from sending the code to a readable message and stays on step 1", async () => {
    h.startPhoneSignIn.mockRejectedValueOnce({ code: "auth/too-many-requests" });
    const user = userEvent.setup();
    renderWithIntl(<SignInView />);
    await sendCode(user);
    expect(await screen.findByRole("alert")).toHaveTextContent(/too many attempts/i);
    expect(screen.getByLabelText(/mobile number/i)).toBeInTheDocument();
  });

  it("rejects a code that is not 6 digits without calling Firebase", async () => {
    const user = userEvent.setup();
    renderWithIntl(<SignInView />);
    await sendCode(user);
    await user.type(await screen.findByLabelText(/6-digit code/i), "123");
    await user.click(screen.getByRole("button", { name: "Verify and continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/6-digit code/i);
    expect(h.confirm).not.toHaveBeenCalled();
  });

  it("shows a wrong-code error, keeps the code step, and never creates a session", async () => {
    h.confirm.mockRejectedValueOnce({ code: "auth/invalid-verification-code" });
    const user = userEvent.setup();
    renderWithIntl(<SignInView />);
    await sendCode(user);
    await user.type(await screen.findByLabelText(/6-digit code/i), "000000");
    await user.click(screen.getByRole("button", { name: "Verify and continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/code is not correct/i);
    expect(h.session.establishSession).not.toHaveBeenCalled();
    expect(h.replace).not.toHaveBeenCalled();
    expect(screen.getByLabelText(/6-digit code/i)).toBeInTheDocument();
  });

  it("counts down, then resend sends a fresh code and restarts the timer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWithIntl(<SignInView />);
    await sendCode(user);
    await screen.findByLabelText(/6-digit code/i);
    expect(screen.getByRole("button", { name: /resend code in 30s/i })).toBeDisabled();

    // One tick at a time: each second re-renders and schedules the next.
    for (let i = 0; i < 30; i++) {
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
    }
    const resend = await screen.findByRole("button", { name: "Resend code" });
    expect(resend).toBeEnabled();
    await user.click(resend);
    await waitFor(() => expect(h.startPhoneSignIn).toHaveBeenCalledTimes(2));
    expect(h.startPhoneSignIn.mock.calls[1][0]).toBe("+919876543210");
    expect(h.dispose).toHaveBeenCalled(); // the previous reCAPTCHA was released
    expect(
      await screen.findByRole("button", { name: /resend code in 30s/i }),
    ).toBeDisabled();
  });

  it("lets the user go back and use a different number", async () => {
    const user = userEvent.setup();
    renderWithIntl(<SignInView />);
    await sendCode(user);
    await screen.findByLabelText(/6-digit code/i);
    await user.click(screen.getByRole("button", { name: "Use a different number" }));
    expect(await screen.findByLabelText(/mobile number/i)).toBeInTheDocument();
    expect(h.dispose).toHaveBeenCalled();
  });
});

describe("SignInView redirects (next param)", () => {
  async function signInWithPhone() {
    const user = userEvent.setup();
    renderWithIntl(<SignInView />);
    await sendCode(user);
    await user.type(await screen.findByLabelText(/6-digit code/i), "123456");
    await user.click(screen.getByRole("button", { name: "Verify and continue" }));
  }

  it("honours a same-origin relative next path", async () => {
    h.search = "next=%2Faccount%2Ffamily";
    await signInWithPhone();
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/account/family"));
  });

  it.each(["//evil.test", "https://evil.test/x", "/\\evil.test", "javascript:alert(1)"])(
    "ignores the open-redirect attempt %s",
    async (bad) => {
      h.search = `next=${encodeURIComponent(bad)}`;
      await signInWithPhone();
      await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/account"));
      expect(h.replace).not.toHaveBeenCalledWith(bad);
    },
  );

  it("skips the form and redirects when the user is already signed in", async () => {
    h.session.status = "authenticated";
    h.auth.user = { uid: "uid-1" };
    h.search = "next=%2Fpujas";
    renderWithIntl(<SignInView />);
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/pujas"));
    expect(h.session.establishSession).not.toHaveBeenCalled();
  });
});

describe("SignInView social and email options", () => {
  it("Google sign-in creates the session and redirects", async () => {
    const user = userEvent.setup();
    renderWithIntl(<SignInView />);
    await user.click(screen.getByRole("button", { name: "Continue with Google" }));
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/account"));
    expect(h.signInWithGoogle).toHaveBeenCalled();
    expect(h.session.establishSession).toHaveBeenCalledTimes(1);
  });

  it("a dismissed Google popup is silent; other failures are shown", async () => {
    const user = userEvent.setup();
    h.signInWithGoogle.mockRejectedValueOnce({ code: "auth/popup-closed-by-user" });
    renderWithIntl(<SignInView />);
    await user.click(screen.getByRole("button", { name: "Continue with Google" }));
    await waitFor(() => expect(h.signInWithGoogle).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();

    h.signInWithGoogle.mockRejectedValueOnce({ code: "auth/popup-blocked" });
    await user.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /blocked the sign-in window/i,
    );
  });

  it("hides Apple unless NEXT_PUBLIC_AUTH_APPLE enables it", async () => {
    const { unmount } = renderWithIntl(<SignInView />);
    expect(screen.queryByRole("button", { name: /apple/i })).not.toBeInTheDocument();
    unmount();

    h.apple = true;
    const user = userEvent.setup();
    renderWithIntl(<SignInView />);
    await user.click(screen.getByRole("button", { name: "Continue with Apple" }));
    await waitFor(() => expect(h.signInWithApple).toHaveBeenCalled());
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/account"));
  });

  it("offers the email link as a collapsed fallback and sends the link", async () => {
    const { sendEmailSignInLink } = await import("@/lib/firebase/sign-in");
    const user = userEvent.setup();
    renderWithIntl(<SignInView />);
    expect(screen.queryByLabelText(/email address/i)).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Use an email link instead" }));
    await user.type(screen.getByLabelText(/email address/i), "asha@example.test");
    await user.click(screen.getByRole("button", { name: "Email me a link" }));
    expect(await screen.findByRole("status")).toHaveTextContent("asha@example.test");
    expect(sendEmailSignInLink).toHaveBeenCalledWith(
      "asha@example.test",
      expect.stringMatching(/\/en\/sign-in\?next=%2Faccount$/),
    );
  });

  it("validates the email address", async () => {
    const user = userEvent.setup();
    renderWithIntl(<SignInView />);
    await user.click(screen.getByRole("button", { name: "Use an email link instead" }));
    await user.type(screen.getByLabelText(/email address/i), "nope");
    await user.click(screen.getByRole("button", { name: "Email me a link" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/valid email/i);
  });
});

describe("SignInView when the account setup fails after sign-in", () => {
  it("shows the API error with retry, and retry succeeds", async () => {
    h.session.establishSession = vi
      .fn()
      .mockRejectedValueOnce(
        new IdentityApiError({ status: 0, code: "NETWORK_ERROR", message: "offline" }),
      )
      .mockResolvedValue(me);
    const user = userEvent.setup();
    renderWithIntl(<SignInView />);
    await user.click(screen.getByRole("button", { name: "Continue with Google" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /couldn.t reach the server/i,
    );
    expect(h.replace).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(h.replace).toHaveBeenCalledWith("/account"));
  });
});

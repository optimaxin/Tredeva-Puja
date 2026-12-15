import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError, type Me } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";

const h = vi.hoisted(() => ({
  startPhoneLink: vi.fn(),
  confirm: vi.fn(),
  dispose: vi.fn(),
  verifyPhone: vi.fn(),
  mergePhoneAccount: vi.fn(),
}));

vi.mock("@/lib/firebase/sign-in", () => ({ startPhoneLink: h.startPhoneLink }));
vi.mock("@/lib/session", () => ({
  useSession: () => ({
    verifyPhone: h.verifyPhone,
    mergePhoneAccount: h.mergePhoneAccount,
  }),
}));

import { PhoneVerification } from "./phone-verification";

const verifiedMe: Me = {
  id: "u1",
  firebaseUid: "uid-1",
  displayName: "Asha",
  email: "asha@example.test",
  phone: "+919876543210",
  photoUrl: null,
  locale: "en",
  roles: ["customer"],
  permissions: [],
  phoneVerified: true,
  phoneVerifiedAt: "2026-11-23T01:00:00Z",
  mustChangePassword: false,
  createdAt: "2026-11-23T00:00:00Z",
};

beforeEach(() => {
  h.confirm.mockReset().mockResolvedValue(undefined);
  h.dispose.mockReset();
  h.startPhoneLink.mockReset().mockResolvedValue({
    confirm: h.confirm,
    dispose: h.dispose,
  });
  h.verifyPhone.mockReset().mockResolvedValue(verifiedMe);
});
afterEach(() => vi.useRealTimers());

type User = ReturnType<typeof userEvent.setup>;

async function sendCode(user: User, number = "98765 43210") {
  await user.type(await screen.findByLabelText(/mobile number/i), number);
  await user.click(screen.getByRole("button", { name: "Send code" }));
}

describe("PhoneVerification", () => {
  it("shows the phone step first with the default heading and focuses the field", async () => {
    renderWithIntl(<PhoneVerification onVerified={vi.fn()} />);
    expect(
      screen.getByRole("heading", { level: 2, name: "Verify your phone number" }),
    ).toBeInTheDocument();
    expect(screen.getByLabelText(/mobile number/i)).toHaveFocus();
    expect(h.startPhoneLink).not.toHaveBeenCalled();
  });

  it("takes heading, description and heading level overrides, and exposes a labelled region", () => {
    renderWithIntl(
      <PhoneVerification
        onVerified={vi.fn()}
        heading="Custom heading"
        description="Custom reason"
        headingAs="h1"
      />,
    );
    expect(
      screen.getByRole("heading", { level: 1, name: "Custom heading" }),
    ).toBeVisible();
    expect(screen.getByText("Custom reason")).toBeVisible();
    expect(screen.getByRole("region", { name: "Custom heading" })).toBeInTheDocument();
  });

  it("rejects an invalid number with a field error and does not contact Firebase", async () => {
    const user = userEvent.setup();
    renderWithIntl(<PhoneVerification onVerified={vi.fn()} />);
    await sendCode(user, "12345");
    expect(await screen.findByText(/doesn.t look right/i)).toBeInTheDocument();
    expect(screen.getByLabelText(/mobile number/i)).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    expect(screen.getByLabelText(/mobile number/i)).toHaveFocus();
    expect(h.startPhoneLink).not.toHaveBeenCalled();
  });

  it("asks for a number when the field is empty", async () => {
    const user = userEvent.setup();
    renderWithIntl(<PhoneVerification onVerified={vi.fn()} />);
    await user.click(screen.getByRole("button", { name: "Send code" }));
    expect(await screen.findByText("Enter your mobile number.")).toBeInTheDocument();
  });

  it("sends the code to the E.164 number (+91 default) and moves to the code step", async () => {
    const user = userEvent.setup();
    renderWithIntl(<PhoneVerification onVerified={vi.fn()} />);
    await sendCode(user);
    const code = await screen.findByLabelText(/6-digit code/i);
    expect(h.startPhoneLink).toHaveBeenCalledTimes(1);
    expect(h.startPhoneLink.mock.calls[0][0]).toBe("+919876543210");
    expect(h.startPhoneLink.mock.calls[0][1]).toBeInstanceOf(HTMLElement); // reCAPTCHA host
    expect(h.startPhoneLink.mock.calls[0][2]).toBe("en");
    expect(code).toHaveFocus();
    expect(screen.getByRole("status")).toHaveTextContent("+91 98••• ••210");
    expect(screen.queryByLabelText(/mobile number/i)).not.toBeInTheDocument();
  });

  it("counts down 30s, then resend sends a fresh code and restarts the timer", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    renderWithIntl(<PhoneVerification onVerified={vi.fn()} />);
    await sendCode(user);
    await screen.findByLabelText(/6-digit code/i);
    expect(screen.getByRole("button", { name: /resend code in 30s/i })).toBeDisabled();
    for (let i = 0; i < 30; i++) {
      await act(async () => {
        vi.advanceTimersByTime(1000);
      });
    }
    const resend = await screen.findByRole("button", { name: "Resend code" });
    expect(resend).toBeEnabled();
    await user.click(resend);
    await waitFor(() => expect(h.startPhoneLink).toHaveBeenCalledTimes(2));
    expect(h.startPhoneLink.mock.calls[1][0]).toBe("+919876543210");
    expect(h.dispose).toHaveBeenCalled(); // previous widget released
    expect(
      await screen.findByRole("button", { name: /resend code in 30s/i }),
    ).toBeDisabled();
  });

  it("lets the user go back and change the number", async () => {
    const user = userEvent.setup();
    renderWithIntl(<PhoneVerification onVerified={vi.fn()} />);
    await sendCode(user);
    await screen.findByLabelText(/6-digit code/i);
    await user.click(screen.getByRole("button", { name: "Use a different number" }));
    expect(await screen.findByLabelText(/mobile number/i)).toHaveFocus();
    expect(h.dispose).toHaveBeenCalled();
  });

  it("requires a 6-digit code before contacting Firebase", async () => {
    const user = userEvent.setup();
    renderWithIntl(<PhoneVerification onVerified={vi.fn()} />);
    await sendCode(user);
    await user.type(await screen.findByLabelText(/6-digit code/i), "123");
    await user.click(screen.getByRole("button", { name: "Verify number" }));
    expect(await screen.findByText("Enter the 6-digit code.")).toBeInTheDocument();
    expect(h.confirm).not.toHaveBeenCalled();
  });

  it("shows a wrong-code error, keeps the code step and never calls the API", async () => {
    h.confirm.mockRejectedValue({ code: "auth/invalid-verification-code" });
    const onVerified = vi.fn();
    const user = userEvent.setup();
    renderWithIntl(<PhoneVerification onVerified={onVerified} />);
    await sendCode(user);
    await user.type(await screen.findByLabelText(/6-digit code/i), "000000");
    await user.click(screen.getByRole("button", { name: "Verify number" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/code is not correct/i);
    expect(screen.getByLabelText(/6-digit code/i)).toHaveFocus();
    expect(h.verifyPhone).not.toHaveBeenCalled();
    expect(onVerified).not.toHaveBeenCalled();
  });

  it("says the number belongs to another account when it is already in use", async () => {
    h.startPhoneLink.mockRejectedValue({ code: "auth/credential-already-in-use" });
    const user = userEvent.setup();
    renderWithIntl(<PhoneVerification onVerified={vi.fn()} />);
    await sendCode(user);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /belongs to another account/i,
    );
    // Still on the number step so they can type a different one.
    expect(screen.getByLabelText(/mobile number/i)).toBeInTheDocument();
    expect(h.verifyPhone).not.toHaveBeenCalled();
  });

  it("also reads a code that turns out to be in use at confirm time as another account's number", async () => {
    h.confirm.mockRejectedValue({
      code: "auth/account-exists-with-different-credential",
    });
    const user = userEvent.setup();
    renderWithIntl(<PhoneVerification onVerified={vi.fn()} />);
    await sendCode(user);
    await user.type(await screen.findByLabelText(/6-digit code/i), "123456");
    await user.click(screen.getByRole("button", { name: "Verify number" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /belongs to another account/i,
    );
  });

  it("on success confirms the code, THEN calls verifyPhone, THEN onVerified with the new me", async () => {
    const onVerified = vi.fn();
    const user = userEvent.setup();
    renderWithIntl(<PhoneVerification onVerified={onVerified} />);
    await sendCode(user);
    await user.type(await screen.findByLabelText(/6-digit code/i), "123456");
    await user.click(screen.getByRole("button", { name: "Verify number" }));
    await waitFor(() => expect(onVerified).toHaveBeenCalledWith(verifiedMe));
    expect(h.confirm).toHaveBeenCalledWith("123456");
    expect(h.verifyPhone).toHaveBeenCalledTimes(1);
    expect(h.confirm.mock.invocationCallOrder[0]).toBeLessThan(
      h.verifyPhone.mock.invocationCallOrder[0],
    );
    expect(h.verifyPhone.mock.invocationCallOrder[0]).toBeLessThan(
      onVerified.mock.invocationCallOrder[0],
    );
  });

  it("when the API fails after the code was accepted, offers to retry saving (the code is single-use)", async () => {
    h.verifyPhone
      .mockRejectedValueOnce(
        new IdentityApiError({
          status: 400,
          code: "PHONE_TOKEN_MISSING",
          message: "no phone",
        }),
      )
      .mockResolvedValueOnce(verifiedMe);
    const onVerified = vi.fn();
    const user = userEvent.setup();
    renderWithIntl(<PhoneVerification onVerified={onVerified} />);
    await sendCode(user);
    await user.type(await screen.findByLabelText(/6-digit code/i), "123456");
    await user.click(screen.getByRole("button", { name: "Verify number" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      /couldn.t confirm your phone number yet/i,
    );
    expect(screen.queryByLabelText(/6-digit code/i)).not.toBeInTheDocument();
    expect(onVerified).not.toHaveBeenCalled();

    await user.click(screen.getByRole("button", { name: "Try saving again" }));
    await waitFor(() => expect(onVerified).toHaveBeenCalledWith(verifiedMe));
    expect(h.confirm).toHaveBeenCalledTimes(1); // the code is not sent again
    expect(h.verifyPhone).toHaveBeenCalledTimes(2);
  });

  it("when the account already has a linked phone, records it instead of failing", async () => {
    h.startPhoneLink.mockRejectedValue({ code: "auth/provider-already-linked" });
    const onVerified = vi.fn();
    const user = userEvent.setup();
    renderWithIntl(<PhoneVerification onVerified={onVerified} />);
    await sendCode(user);
    await waitFor(() => expect(onVerified).toHaveBeenCalledWith(verifiedMe));
    expect(h.verifyPhone).toHaveBeenCalledTimes(1);
  });

  it("explains an already-linked phone when the API cannot record it", async () => {
    h.startPhoneLink.mockRejectedValue({ code: "auth/provider-already-linked" });
    h.verifyPhone.mockRejectedValue(
      new IdentityApiError({ status: 400, code: "PHONE_TOKEN_MISSING", message: "m" }),
    );
    const user = userEvent.setup();
    renderWithIntl(<PhoneVerification onVerified={vi.fn()} />);
    await sendCode(user);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /already linked to your account/i,
    );
  });

  it("shows Cancel only when onCancel is given", async () => {
    const onCancel = vi.fn();
    const user = userEvent.setup();
    const first = renderWithIntl(<PhoneVerification onVerified={vi.fn()} />);
    expect(screen.queryByRole("button", { name: "Cancel" })).not.toBeInTheDocument();
    first.unmount();
    renderWithIntl(<PhoneVerification onVerified={vi.fn()} onCancel={onCancel} />);
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });

  it("renders in Hindi", () => {
    renderWithIntl(<PhoneVerification onVerified={vi.fn()} />, { locale: "hi" });
    expect(
      screen.getByRole("heading", { name: "अपना फ़ोन नंबर सत्यापित करें" }),
    ).toBeInTheDocument();
  });

  it("releases the reCAPTCHA widget on unmount", async () => {
    const user = userEvent.setup();
    const { unmount } = renderWithIntl(<PhoneVerification onVerified={vi.fn()} />);
    await sendCode(user);
    await screen.findByLabelText(/6-digit code/i);
    unmount();
    expect(h.dispose).toHaveBeenCalled();
  });
});

describe("PhoneVerification: number already on another account", () => {
  it("merges automatically, then reports the verified me", async () => {
    const { PhoneOwnedError } = await import("@/lib/firebase/auth-errors");
    h.confirm.mockRejectedValue(new PhoneOwnedError("owner-token"));
    h.mergePhoneAccount.mockResolvedValue(verifiedMe);
    const onVerified = vi.fn();
    const user = userEvent.setup();
    renderWithIntl(<PhoneVerification onVerified={onVerified} />);
    await sendCode(user);
    await user.type(await screen.findByLabelText(/6-digit code/i), "123456");
    await user.click(screen.getByRole("button", { name: "Verify number" }));
    await waitFor(() => expect(onVerified).toHaveBeenCalledWith(verifiedMe));
    expect(h.mergePhoneAccount).toHaveBeenCalledWith("owner-token");
  });

  it("shows the API's message when the merge is refused", async () => {
    const { PhoneOwnedError } = await import("@/lib/firebase/auth-errors");
    h.confirm.mockRejectedValue(new PhoneOwnedError("owner-token"));
    h.mergePhoneAccount.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "ACCOUNT_MERGE_CONFLICT", message: "x" }),
    );
    const user = userEvent.setup();
    renderWithIntl(<PhoneVerification onVerified={vi.fn()} />);
    await sendCode(user);
    await user.type(await screen.findByLabelText(/6-digit code/i), "123456");
    await user.click(screen.getByRole("button", { name: "Verify number" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /sign in with that account/i,
    );
  });
});

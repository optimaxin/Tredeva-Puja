import { act, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";
import { OtpEntry } from "./otp-entry";

const apiError = (code: "OTP_INVALID" | "OTP_LOCKED", details: unknown, status = 409) =>
  new IdentityApiError({ status, code, message: code, details });

describe("OtpEntry", () => {
  beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
  afterEach(() => vi.useRealTimers());
  const typing = () => userEvent.setup({ advanceTimers: vi.advanceTimersByTime });

  it("accepts digits only, up to four, and enables the button at four", async () => {
    const user = typing();
    renderWithIntl(
      <OtpEntry otp={{ locked: false, attemptsLeft: 5 }} onSubmit={vi.fn()} />,
    );
    const input = screen.getByLabelText("Door code");
    const submit = screen.getByRole("button", { name: "Start the puja" });
    expect(submit).toBeDisabled();
    await user.type(input, "12a3-45");
    expect(input).toHaveValue("1234");
    expect(submit).toBeEnabled();
    expect(screen.getByTestId("otp-attempts")).toHaveTextContent("5 tries left");
  });

  it("submits the code", async () => {
    const user = typing();
    const onSubmit = vi.fn().mockResolvedValue(undefined);
    renderWithIntl(
      <OtpEntry otp={{ locked: false, attemptsLeft: 5 }} onSubmit={onSubmit} />,
    );
    await user.type(screen.getByLabelText("Door code"), "4821");
    await user.click(screen.getByRole("button", { name: "Start the puja" }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith("4821"));
  });

  it("shows attempts left after a wrong code and clears the field", async () => {
    const user = typing();
    const onSubmit = vi
      .fn()
      .mockRejectedValue(apiError("OTP_INVALID", { attemptsLeft: 3 }));
    renderWithIntl(
      <OtpEntry otp={{ locked: false, attemptsLeft: 5 }} onSubmit={onSubmit} />,
    );
    await user.type(screen.getByLabelText("Door code"), "0000");
    await user.click(screen.getByRole("button", { name: "Start the puja" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("isn’t correct");
    expect(screen.getByTestId("otp-attempts")).toHaveTextContent("3 tries left");
    expect(screen.getByLabelText("Door code")).toHaveValue("");
  });

  it("singular wording for the last try", async () => {
    renderWithIntl(
      <OtpEntry otp={{ locked: false, attemptsLeft: 1 }} onSubmit={vi.fn()} />,
    );
    expect(screen.getByTestId("otp-attempts")).toHaveTextContent("1 try left");
  });

  it("locks with a live countdown from retryAfterSeconds and unlocks at zero", async () => {
    const user = typing();
    const onSubmit = vi
      .fn()
      .mockRejectedValue(apiError("OTP_LOCKED", { retryAfterSeconds: 90 }, 423));
    renderWithIntl(
      <OtpEntry otp={{ locked: false, attemptsLeft: 1 }} onSubmit={onSubmit} />,
    );
    await user.type(screen.getByLabelText("Door code"), "9999");
    await user.click(screen.getByRole("button", { name: "Start the puja" }));
    const locked = await screen.findByTestId("otp-locked");
    expect(locked).toHaveTextContent("1:30");
    expect(screen.getByLabelText("Door code")).toBeDisabled();
    expect(screen.getByRole("button", { name: "Start the puja" })).toBeDisabled();
    act(() => vi.advanceTimersByTime(31_000));
    expect(screen.getByTestId("otp-locked")).toHaveTextContent("0:59");
    act(() => vi.advanceTimersByTime(60_000));
    await waitFor(() => expect(screen.queryByTestId("otp-locked")).toBeNull());
    expect(screen.getByLabelText("Door code")).toBeEnabled();
  });

  it("shows the locked state from the job when the time left is unknown", () => {
    renderWithIntl(
      <OtpEntry otp={{ locked: true, attemptsLeft: 0 }} onSubmit={vi.fn()} />,
    );
    expect(screen.getByTestId("otp-locked")).toHaveTextContent(/locked for a while/);
    expect(screen.getByLabelText("Door code")).toBeDisabled();
  });

  it("takes fresh numbers when the job refreshes (an admin reset the OTP)", async () => {
    function Harness() {
      const [otp, setOtp] = useState({ locked: true, attemptsLeft: 0 });
      return (
        <>
          <button onClick={() => setOtp({ locked: false, attemptsLeft: 5 })}>
            reset
          </button>
          <OtpEntry otp={otp} onSubmit={vi.fn()} />
        </>
      );
    }
    const user = typing();
    renderWithIntl(<Harness />);
    expect(screen.getByLabelText("Door code")).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "reset" }));
    await waitFor(() => expect(screen.getByLabelText("Door code")).toBeEnabled());
    expect(screen.getByTestId("otp-attempts")).toHaveTextContent("5 tries left");
  });
});

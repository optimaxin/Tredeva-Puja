import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CreatedAccount } from "@/lib/api/admin-hiring";
import { IdentityApiError } from "@/lib/api/identity";
import { renderWithIntl } from "@/test/intl";
import { CreateAccountSheet } from "./create-account-sheet";

const createAccount = vi.fn();
const onCreated = vi.fn();

const created: CreatedAccount = {
  userId: "u1",
  panditId: "p1",
  loginEmail: "ravi@example.com",
  temporaryPassword: "Temp-pass-9876",
  loginUrl: "https://app.example/en/sign-in?next=%2Fpandit",
};

function Harness() {
  const [open, setOpen] = useState(true);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        reopen
      </button>
      <CreateAccountSheet
        open={open}
        onOpenChange={setOpen}
        applicationId="h1"
        applicantName="Ravi Sharma"
        maskedEmail="r***@gmail.com"
        onCreated={onCreated}
        api={{ createAccount }}
      />
    </>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  createAccount.mockResolvedValue(created);
});

describe("CreateAccountSheet", () => {
  it("asks for the login email and hints at the masked address, never prefilling it", async () => {
    renderWithIntl(<Harness />);
    const dialog = await screen.findByRole("dialog");
    expect(dialog).toHaveTextContent("Ravi Sharma");
    expect(dialog).toHaveTextContent("r***@gmail.com");
    expect(screen.getByLabelText(/Login email/)).toHaveValue("");
  });

  it("validates the email and a typed password before calling the API", async () => {
    const user = userEvent.setup();
    renderWithIntl(<Harness />);
    await user.click(await screen.findByRole("button", { name: "Create account" }));
    expect(await screen.findByText("Enter a valid email address.")).toBeInTheDocument();
    expect(createAccount).not.toHaveBeenCalled();

    await user.type(screen.getByLabelText(/Login email/), "ravi@example.com");
    await user.click(screen.getByRole("checkbox"));
    await user.type(screen.getByLabelText(/Temporary password/), "short");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByText(/must be 10 to 64 characters/)).toBeInTheDocument();
    expect(createAccount).not.toHaveBeenCalled();
  });

  it("lets the server generate the password when asked, and shows it once", async () => {
    const user = userEvent.setup();
    renderWithIntl(<Harness />);
    await user.type(await screen.findByLabelText(/Login email/), " ravi@example.com ");
    await user.click(screen.getByRole("button", { name: "Create account" }));

    expect(createAccount).toHaveBeenCalledWith("h1", { loginEmail: "ravi@example.com" });
    expect(onCreated).toHaveBeenCalledTimes(1);

    // The one-time card: password masked until revealed, with copy buttons and a share text.
    const card = await screen.findByTestId("credentials-card");
    expect(card).toHaveTextContent("only time the password is shown");
    expect(screen.getByTestId("credentials-email")).toHaveTextContent("ravi@example.com");
    expect(screen.getByTestId("credentials-password")).not.toHaveTextContent(
      "Temp-pass-9876",
    );
    expect(screen.getByRole("button", { name: /Copy password/ })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /Copy email/ })).toBeInTheDocument();
    expect(screen.getByTestId("share-text")).toHaveTextContent(
      "Temporary password: Temp-pass-9876",
    );
    expect(screen.getByTestId("share-text")).toHaveTextContent(created.loginUrl);

    await user.click(screen.getByRole("button", { name: /Show/ }));
    expect(screen.getByTestId("credentials-password")).toHaveTextContent(
      "Temp-pass-9876",
    );
  });

  it("sends a typed password instead of generating one", async () => {
    const user = userEvent.setup();
    renderWithIntl(<Harness />);
    await user.type(await screen.findByLabelText(/Login email/), "ravi@example.com");
    await user.click(screen.getByRole("checkbox"));
    await user.type(screen.getByLabelText(/Temporary password/), "Chosen-pass-123");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(createAccount).toHaveBeenCalledWith("h1", {
      loginEmail: "ravi@example.com",
      temporaryPassword: "Chosen-pass-123",
    });
  });

  it("cannot be dismissed while the password is on screen", async () => {
    const user = userEvent.setup();
    renderWithIntl(<Harness />);
    await user.type(await screen.findByLabelText(/Login email/), "ravi@example.com");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await screen.findByTestId("credentials-card");

    await user.keyboard("{Escape}");
    expect(screen.getByTestId("credentials-card")).toBeInTheDocument();
    // No close (X) button either: only the explicit acknowledgement closes it.
    expect(screen.queryByRole("button", { name: "Close" })).not.toBeInTheDocument();
  });

  it("drops the password for good once acknowledged: reopening shows the empty form", async () => {
    const user = userEvent.setup();
    renderWithIntl(<Harness />);
    await user.type(await screen.findByLabelText(/Login email/), "ravi@example.com");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    await user.click(
      await screen.findByRole("button", { name: "I have saved these details" }),
    );

    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(document.body).not.toHaveTextContent("Temp-pass-9876");

    await user.click(screen.getByRole("button", { name: "reopen" }));
    expect(await screen.findByLabelText(/Login email/)).toHaveValue("");
    expect(document.body).not.toHaveTextContent("Temp-pass-9876");
    expect(screen.queryByTestId("credentials-card")).not.toBeInTheDocument();
  });

  it("shows EMAIL_IN_USE without saying whose account it is, and keeps the form", async () => {
    createAccount.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "EMAIL_IN_USE", message: "taken" }),
    );
    const user = userEvent.setup();
    renderWithIntl(<Harness />);
    await user.type(await screen.findByLabelText(/Login email/), "ravi@example.com");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /already used by another account/,
    );
    expect(onCreated).not.toHaveBeenCalled();
    expect(screen.queryByTestId("credentials-card")).not.toBeInTheDocument();
  });

  it("reports DOCUMENTS_NOT_ACCEPTED in plain words", async () => {
    createAccount.mockRejectedValue(
      new IdentityApiError({
        status: 409,
        code: "DOCUMENTS_NOT_ACCEPTED",
        message: "docs",
      }),
    );
    const user = userEvent.setup();
    renderWithIntl(<Harness />);
    await user.type(await screen.findByLabelText(/Login email/), "ravi@example.com");
    await user.click(screen.getByRole("button", { name: "Create account" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/must all be accepted/);
  });
});

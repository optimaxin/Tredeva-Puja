import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import type {
  AdminTempleDetail,
  TempleOnboarding as OnboardingView,
} from "@/lib/temples/types";
import { renderWithIntl } from "@/test/intl";
import { TempleOnboarding, stepsDone } from "./temple-onboarding";

const onboarding = (over: Partial<OnboardingView> = {}): OnboardingView => ({
  steps: {
    registration_no: false,
    trust_document: false,
    bank_verified: false,
    video_verified: false,
    linked_account: false,
  },
  missing: [
    "registration_no",
    "trust_document",
    "bank_verified",
    "video_verified",
    "linked_account",
  ],
  document: { kind: null, mime: null, uploadedAt: null, uploadedBy: null },
  bank: {
    onFile: false,
    holderName: null,
    ifsc: null,
    last4: null,
    updatedAt: null,
    verifiedAt: null,
    verifiedBy: null,
  },
  video: { notes: null, verifiedAt: null, verifiedBy: null },
  activatedAt: null,
  activatedBy: null,
  linkedAccount: { status: "not_started" },
  ...over,
});

const temple = (
  over: Partial<AdminTempleDetail> = {},
  o: Partial<OnboardingView> = {},
): AdminTempleDetail => ({
  id: "t1",
  slug: "kashi",
  name: "Kashi Temple",
  nameHi: null,
  legalName: "Shri Kashi Mandir Trust",
  registrationNo: null,
  city: "Varanasi",
  state: "Uttar Pradesh",
  deitySlugs: [],
  description: null,
  descriptionHi: null,
  images: [],
  latitude: null,
  longitude: null,
  status: "onboarding",
  commissionBps: 0,
  createdAt: "2026-11-01T00:00:00.000Z",
  updatedAt: "2026-11-01T00:00:00.000Z",
  onboarding: onboarding(o),
  ...over,
});

const withDoc = {
  document: {
    kind: "trust_deed",
    mime: "application/pdf",
    uploadedAt: "2026-11-02T00:00:00.000Z",
    uploadedBy: "u",
  },
  steps: {
    registration_no: true,
    trust_document: true,
    bank_verified: false,
    video_verified: false,
    linked_account: false,
  },
  missing: [
    "bank_verified",
    "video_verified",
    "linked_account",
  ] as OnboardingView["missing"],
};
const bankOnFile = {
  onFile: true,
  holderName: "Shri Kashi Mandir Trust",
  ifsc: "SBIN0001234",
  last4: "9012",
  updatedAt: "2026-11-03T00:00:00.000Z",
  verifiedAt: null,
  verifiedBy: null,
};
const readyForLinked = (): AdminTempleDetail =>
  temple(
    { registrationNo: "REG-1" },
    {
      ...withDoc,
      bank: {
        ...bankOnFile,
        verifiedAt: "2026-11-03T05:00:00.000Z",
        verifiedBy: "Admin A",
      },
      steps: { ...withDoc.steps, bank_verified: true },
      missing: ["video_verified", "linked_account"],
    },
  );

const NUMBER = "123456789012";

function api(over: Record<string, unknown> = {}) {
  return {
    temples: {
      uploadDocument: vi.fn(),
      documentUrl: vi.fn(),
      saveBank: vi.fn(),
      verifyBank: vi.fn(),
      saveVideo: vi.fn(),
      createLinkedAccount: vi.fn(),
      refreshLinkedAccount: vi.fn(),
      activate: vi.fn(),
      suspend: vi.fn(),
      ...over,
    },
  };
}

function Harness({
  initial,
  a,
}: {
  initial: AdminTempleDetail;
  a: ReturnType<typeof api>;
}) {
  const [t, setT] = useState(initial);
  return <TempleOnboarding temple={t} onUpdate={setT} api={a as never} />;
}

const step = (id: string) => screen.getByTestId(id);

describe("TempleOnboarding wizard", () => {
  it("shows the steps, which are done (as the API reports them), and the activation card", () => {
    const t = temple({ registrationNo: "REG-1" }, withDoc);
    expect(stepsDone(t).trust_document).toBe(true);
    renderWithIntl(<Harness initial={t} a={api()} />);
    expect(within(step("step-document")).getByText("Done")).toBeInTheDocument();
    expect(within(step("step-bank")).getByText("To do")).toBeInTheDocument();
    expect(within(step("step-video")).getByText("To do")).toBeInTheDocument();
    expect(within(step("step-linked")).getByText("To do")).toBeInTheDocument();
    expect(within(step("step-document")).getByTestId("document-saved")).toHaveTextContent(
      "REG-1",
    );
    expect(
      within(step("step-activation")).getByTestId("local-missing"),
    ).toHaveTextContent("Bank account verified, Video verification, Payout account");
  });

  it("uploads the trust document: only PDF/JPG/PNG/WebP up to 5 MB, registration number required, file sent as the body", async () => {
    const user = userEvent.setup();
    const a = api({
      uploadDocument: vi.fn().mockResolvedValue(onboarding(withDoc)),
    });
    renderWithIntl(<Harness initial={temple()} a={a} />);
    const doc = step("step-document");
    const input = within(doc).getByLabelText(/^File/) as HTMLInputElement;
    const upload = within(doc).getByRole("button", { name: "Upload document" });

    fireEvent.change(input, {
      target: { files: [new File(["x"], "notes.txt", { type: "text/plain" })] },
    });
    expect(
      await within(doc).findByText("Use a PDF, JPG, PNG or WebP file."),
    ).toBeInTheDocument();
    expect(upload).toBeDisabled();

    const big = new File(["x"], "big.pdf", { type: "application/pdf" });
    Object.defineProperty(big, "size", { value: 5 * 1024 * 1024 + 1 });
    fireEvent.change(input, { target: { files: [big] } });
    expect(
      await within(doc).findByText("The file is larger than 5 MB."),
    ).toBeInTheDocument();
    expect(upload).toBeDisabled();

    fireEvent.change(input, {
      target: { files: [new File(["x"], "deed.pdf", { type: "application/pdf" })] },
    });
    expect(upload).toBeDisabled(); // no registration number yet
    await user.type(within(doc).getByLabelText(/Registration number/), "REG-9");
    await user.selectOptions(
      within(doc).getByLabelText("Document type"),
      "society_certificate",
    );
    expect(upload).toBeEnabled();
    await user.click(upload);
    await waitFor(() => expect(a.temples.uploadDocument).toHaveBeenCalled());
    const call = a.temples.uploadDocument.mock.calls[0]!;
    expect(call[0]).toBe("t1");
    expect(call[1]).toMatchObject({
      kind: "society_certificate",
      registrationNo: "REG-9",
    });
    expect((call[1] as { file: File }).file.name).toBe("deed.pdf");
    expect(await within(doc).findByText("Done")).toBeInTheDocument();
  });

  it("opens the trust document through a short-lived signed link, minted only on click", async () => {
    const user = userEvent.setup();
    const a = api({
      documentUrl: vi.fn().mockResolvedValue({
        url: "https://files.example.org/d?sig=abc",
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      }),
    });
    renderWithIntl(<Harness initial={temple({ registrationNo: "R" }, withDoc)} a={a} />);
    expect(a.temples.documentUrl).not.toHaveBeenCalled();
    await user.click(
      within(step("step-document")).getByRole("button", { name: "View document" }),
    );
    const link = await within(step("step-document")).findByRole("link", {
      name: /Open document/,
    });
    expect(link).toHaveAttribute("href", "https://files.example.org/d?sig=abc");
    expect(link).toHaveAttribute("rel", "noopener noreferrer");
  });

  it("never links a non-https document URL", async () => {
    const user = userEvent.setup();
    const a = api({
      documentUrl: vi.fn().mockResolvedValue({
        url: "javascript:alert(1)",
        expiresAt: new Date(Date.now() + 300_000).toISOString(),
      }),
    });
    renderWithIntl(<Harness initial={temple({ registrationNo: "R" }, withDoc)} a={a} />);
    await user.click(
      within(step("step-document")).getByRole("button", { name: "View document" }),
    );
    await waitFor(() => expect(a.temples.documentUrl).toHaveBeenCalled());
    expect(within(step("step-document")).queryByRole("link")).toBeNull();
  });

  it("bank form: both entries must match, the number is sent once and never shown again", async () => {
    const user = userEvent.setup();
    const saved = onboarding({ ...withDoc, bank: bankOnFile });
    const a = api({ saveBank: vi.fn().mockResolvedValue(saved) });
    renderWithIntl(<Harness initial={temple()} a={a} />);
    const bank = step("step-bank");
    const account = within(bank).getByLabelText(/^Account number/) as HTMLInputElement;
    const confirm = within(bank).getByLabelText(
      /Confirm account number/,
    ) as HTMLInputElement;
    expect(account.type).toBe("password");
    expect(confirm.type).toBe("password");

    await user.type(
      within(bank).getByLabelText(/Account holder name/),
      "Shri Kashi Mandir Trust",
    );
    await user.type(within(bank).getByLabelText(/IFSC/), "sbin0001234");
    await user.type(account, NUMBER);
    await user.type(confirm, "123456789013");
    await user.click(within(bank).getByRole("button", { name: "Save bank details" }));
    expect(
      await within(bank).findByText("The two account numbers do not match."),
    ).toBeInTheDocument();
    expect(a.temples.saveBank).not.toHaveBeenCalled();

    await user.clear(confirm);
    await user.type(confirm, NUMBER);
    await user.click(within(bank).getByRole("button", { name: "Save bank details" }));
    await waitFor(() => expect(a.temples.saveBank).toHaveBeenCalledTimes(1));
    expect(a.temples.saveBank).toHaveBeenCalledWith("t1", {
      holderName: "Shri Kashi Mandir Trust",
      ifsc: "SBIN0001234",
      accountNumber: NUMBER,
    });
    await waitFor(() => expect(account.value).toBe(""));
    expect(confirm.value).toBe("");
    expect(within(bank).getByTestId("bank-saved")).toHaveTextContent(
      "account ending 9012",
    );
    expect(document.body.textContent).not.toContain(NUMBER);
    expect(document.body.innerHTML).not.toContain(NUMBER);
  });

  it("accepts 5 to 20 digit account numbers, like the API", async () => {
    const user = userEvent.setup();
    const a = api({
      saveBank: vi.fn().mockResolvedValue(onboarding({ bank: bankOnFile })),
    });
    renderWithIntl(<Harness initial={temple()} a={a} />);
    const bank = step("step-bank");
    await user.type(within(bank).getByLabelText(/Account holder name/), "Trust");
    await user.type(within(bank).getByLabelText(/IFSC/), "SBIN0001234");
    await user.type(within(bank).getByLabelText(/^Account number/), "12345");
    await user.type(within(bank).getByLabelText(/Confirm account number/), "12345");
    await user.click(within(bank).getByRole("button", { name: "Save bank details" }));
    await waitFor(() => expect(a.temples.saveBank).toHaveBeenCalled());
    expect(a.temples.saveBank.mock.calls[0]![1].accountNumber).toBe("12345");
  });

  it("does not echo the account number back when the save fails", async () => {
    const user = userEvent.setup();
    const a = api({
      saveBank: vi.fn().mockRejectedValue(
        new IdentityApiError({
          status: 400,
          code: "VALIDATION_ERROR",
          message: `bad ${NUMBER}`,
        }),
      ),
    });
    renderWithIntl(<Harness initial={temple()} a={a} />);
    const bank = step("step-bank");
    await user.type(within(bank).getByLabelText(/Account holder name/), "Trust");
    await user.type(within(bank).getByLabelText(/IFSC/), "SBIN0001234");
    await user.type(within(bank).getByLabelText(/^Account number/), NUMBER);
    await user.type(within(bank).getByLabelText(/Confirm account number/), NUMBER);
    await user.click(within(bank).getByRole("button", { name: "Save bank details" }));
    expect(await within(bank).findByRole("alert")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain(NUMBER);
  });

  it("bank verified needs the attestation, naming the trust, and sends holderMatchesLegalName", async () => {
    const user = userEvent.setup();
    const t = temple({}, { ...withDoc, bank: bankOnFile });
    const verified = onboarding({
      ...withDoc,
      bank: {
        ...bankOnFile,
        verifiedAt: "2026-11-03T05:00:00.000Z",
        verifiedBy: "Admin A",
      },
    });
    const a = api({ verifyBank: vi.fn().mockResolvedValue(verified) });
    renderWithIntl(<Harness initial={t} a={a} />);
    const bank = step("step-bank");
    const verify = within(bank).getByRole("button", { name: "Mark bank verified" });
    expect(verify).toBeDisabled();
    await user.click(
      within(bank).getByRole("checkbox", {
        name: /matches the trust’s legal name: Shri Kashi Mandir Trust/,
      }),
    );
    expect(verify).toBeEnabled();
    await user.click(verify);
    await waitFor(() => expect(a.temples.verifyBank).toHaveBeenCalledWith("t1"));
    expect(await within(bank).findByTestId("bank-verified")).toHaveTextContent("Admin A");
  });

  it("without saved bank details the attestation cannot be given", () => {
    renderWithIntl(<Harness initial={temple()} a={api()} />);
    const bank = step("step-bank");
    expect(within(bank).getByRole("checkbox")).toBeDisabled();
    expect(
      within(bank).getByRole("button", { name: "Mark bank verified" }),
    ).toBeDisabled();
  });

  it("video verification needs real notes (no date: the API records who and when)", async () => {
    const user = userEvent.setup();
    const a = api({
      saveVideo: vi.fn().mockResolvedValue(
        onboarding({
          video: {
            notes: "n",
            verifiedAt: "2026-11-03T05:00:00.000Z",
            verifiedBy: "Admin A",
          },
          steps: { ...onboarding().steps, video_verified: true },
        }),
      ),
    });
    renderWithIntl(<Harness initial={temple()} a={a} />);
    const video = step("step-video");
    expect(within(video).queryByLabelText(/Date/)).toBeNull();
    const save = within(video).getByRole("button", { name: "Save verification" });
    expect(save).toBeDisabled();
    await user.type(within(video).getByLabelText(/^Notes/), "short");
    expect(save).toBeDisabled();
    await user.type(
      within(video).getByLabelText(/^Notes/),
      " and now a proper long note",
    );
    expect(save).toBeEnabled();
    await user.click(save);
    await waitFor(() =>
      expect(a.temples.saveVideo).toHaveBeenCalledWith("t1", {
        notes: "short and now a proper long note",
      }),
    );
    expect(await within(video).findByTestId("video-saved")).toHaveTextContent("Admin A");
  });

  it("the linked account needs the document and a verified bank before its form appears", () => {
    renderWithIntl(<Harness initial={temple()} a={api()} />);
    const linked = step("step-linked");
    expect(within(linked).queryByTestId("linked-form")).toBeNull();
    expect(
      within(linked).getByText(
        /Upload the trust document and verify the bank account first/,
      ),
    ).toBeInTheDocument();
  });

  async function fillLinked(
    user: ReturnType<typeof userEvent.setup>,
    linked: HTMLElement,
  ) {
    await user.type(within(linked).getByLabelText(/Contact email/), "trust@example.org");
    await user.type(within(linked).getByLabelText(/Contact phone/), "9876543210");
    await user.type(within(linked).getByLabelText(/Contact person/), "Ravi Sharma");
    await user.type(within(linked).getByLabelText(/^Category/), "ngo");
    await user.type(within(linked).getByLabelText(/^Subcategory/), "religious");
    await user.type(
      within(linked).getByLabelText(/Registered address, line 1/),
      "1 Temple Road",
    );
    await user.type(within(linked).getByLabelText(/^City/), "Varanasi");
    await user.selectOptions(within(linked).getByLabelText(/^State/), "Uttar Pradesh");
    await user.type(within(linked).getByLabelText(/PIN code/), "221001");
  }

  it("creates the linked account from a form of the details Route needs, then refreshes it", async () => {
    const user = userEvent.setup();
    const a = api({
      createLinkedAccount: vi.fn().mockResolvedValue({
        status: "under_review",
        statusDetail: "requirements: kyc",
        providerAccountId: "acc_1",
        providerProductId: "prd_1",
        settlementSubmitted: true,
        lastSyncedAt: "2026-11-04T00:00:00.000Z",
      }),
      refreshLinkedAccount: vi.fn().mockResolvedValue({
        status: "activated",
        statusDetail: null,
        providerAccountId: "acc_1",
        providerProductId: "prd_1",
        settlementSubmitted: true,
        lastSyncedAt: "2026-11-05T00:00:00.000Z",
      }),
    });
    renderWithIntl(<Harness initial={readyForLinked()} a={a} />);
    const linked = step("step-linked");
    const create = within(linked).getByRole("button", { name: "Create linked account" });
    await user.click(create);
    expect(await within(linked).findByText("Enter a valid email.")).toBeInTheDocument();
    expect(a.temples.createLinkedAccount).not.toHaveBeenCalled();

    await fillLinked(user, linked);
    await user.type(within(linked).getByLabelText(/^PAN/), "abcde1234f");
    await user.click(create);
    await waitFor(() => expect(a.temples.createLinkedAccount).toHaveBeenCalled());
    expect(a.temples.createLinkedAccount.mock.calls[0]![0]).toBe("t1");
    expect(a.temples.createLinkedAccount.mock.calls[0]![1]).toEqual({
      email: "trust@example.org",
      phone: "9876543210",
      contactName: "Ravi Sharma",
      businessType: "trust",
      category: "ngo",
      subcategory: "religious",
      address: {
        street1: "1 Temple Road",
        city: "Varanasi",
        state: "Uttar Pradesh",
        postalCode: "221001",
      },
      pan: "ABCDE1234F",
    });
    expect(await within(linked).findByText("Under review")).toBeInTheDocument();
    expect(within(linked).getByTestId("linked-detail")).toHaveTextContent(
      "requirements: kyc",
    );
    expect(within(linked).queryByTestId("linked-form")).toBeNull();
    await user.click(within(linked).getByRole("button", { name: "Refresh status" }));
    expect(await within(linked).findByText("Activated")).toBeInTheDocument();
    expect(within(linked).getByText("Done")).toBeInTheDocument();
  });

  it("a half-done creation offers Resume (the same form, no second account)", () => {
    const t = readyForLinked();
    t.onboarding.linkedAccount = {
      status: "created",
      providerAccountId: "acc_1",
      providerProductId: null,
      settlementSubmitted: false,
      lastSyncedAt: null,
    };
    renderWithIntl(<Harness initial={t} a={api()} />);
    const linked = step("step-linked");
    expect(within(linked).getByTestId("linked-incomplete")).toBeInTheDocument();
    expect(
      within(linked).getByRole("button", { name: "Resume linked account" }),
    ).toBeInTheDocument();
    expect(
      within(linked).queryByRole("button", { name: "Create linked account" }),
    ).toBeNull();
  });

  it("activation: needs the confirm tick, and lists the missing steps from TEMPLE_NOT_READY", async () => {
    const user = userEvent.setup();
    const a = api({
      activate: vi.fn().mockRejectedValue(
        new IdentityApiError({
          status: 409,
          code: "TEMPLE_NOT_READY",
          message: "x",
          details: {
            missing: ["bank_verified", "linked_account", "legal_name_min_4_characters"],
          },
        }),
      ),
    });
    renderWithIntl(<Harness initial={temple()} a={a} />);
    const card = step("step-activation");
    const activate = within(card).getByRole("button", { name: "Activate temple" });
    expect(activate).toBeDisabled();
    expect(within(card).getByTestId("local-missing")).toHaveTextContent(
      "Registration number",
    );
    await user.click(within(card).getByRole("checkbox"));
    await user.click(activate);
    const list = await within(card).findByTestId("not-ready");
    expect(
      within(list)
        .getAllByRole("listitem")
        .map((li) => li.textContent),
    ).toEqual([
      "Bank account verified",
      "Payout account",
      "Legal name of at least 4 characters",
    ]);
    expect(within(card).queryAllByRole("alert")).toHaveLength(1);
  });

  it("activates a ready temple and then offers suspend, which needs a reason", async () => {
    const user = userEvent.setup();
    const a = api({
      activate: vi.fn().mockResolvedValue(temple({ status: "active" })),
      suspend: vi.fn().mockResolvedValue(temple({ status: "suspended" })),
    });
    renderWithIntl(<Harness initial={temple()} a={a} />);
    const card = step("step-activation");
    await user.click(within(card).getByRole("checkbox"));
    await user.click(within(card).getByRole("button", { name: "Activate temple" }));
    expect(await within(card).findByText("This temple is active.")).toBeInTheDocument();

    await user.click(within(card).getByRole("button", { name: "Suspend temple" }));
    const confirm = within(card).getByRole("button", { name: "Suspend temple" });
    expect(confirm).toBeDisabled();
    await user.type(within(card).getByLabelText(/Reason for suspending/), "Bank change");
    await user.click(confirm);
    await waitFor(() =>
      expect(a.temples.suspend).toHaveBeenCalledWith("t1", "Bank change"),
    );
    expect(
      await within(card).findByRole("button", { name: "Reactivate temple" }),
    ).toBeInTheDocument();
  });
});

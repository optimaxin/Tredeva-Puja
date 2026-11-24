import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { IdentityApiError } from "@/lib/api/identity";
import type * as PanditModule from "@/lib/api/pandit";
import type { DocumentSummary, PanditApplication } from "@/lib/api/pandit";
import { renderWithIntl } from "@/test/intl";

const api = vi.hoisted(() => ({
  getApplication: vi.fn(),
  startApplication: vi.fn(),
  updateApplication: vi.fn(),
  uploadDocument: vi.fn(),
  deleteDocument: vi.fn(),
  saveBank: vi.fn(),
  submit: vi.fn(),
}));
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));

vi.mock("@/lib/api/pandit", async (importOriginal) => ({
  ...(await importOriginal<typeof PanditModule>()),
  panditApi: api,
}));
// The real map needs WebGL; the area step only depends on this small contract.
vi.mock("@/components/account/address-map-lazy", () => ({
  LazyAddressMap: ({ onPick }: { onPick: (lat: number, lng: number) => void }) => (
    <button type="button" onClick={() => onPick(28.61391234, 77.20899999)}>
      fake map click
    </button>
  ),
}));
vi.mock("@/i18n/navigation", async () => ({
  Link: ({ href, children, ...rest }: { href: string; children?: React.ReactNode }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useRouter: () => router,
  usePathname: () => "/pandit/apply",
}));

import { ApplyWizard } from "./apply-wizard";

const doc = (kind: DocumentSummary["kind"]): DocumentSummary => ({
  id: `d-${kind}`,
  kind,
  mimeType: "image/jpeg",
  sizeBytes: 1000,
  review: "uploaded",
  reviewNote: null,
  uploadedAt: "2026-11-23T00:00:00Z",
});

const blank: PanditApplication = {
  id: "a1",
  status: "pending",
  fullName: null,
  dateOfBirth: null,
  gender: null,
  bio: null,
  education: [],
  experienceYears: null,
  specializations: [],
  languages: [],
  serviceLocation: null,
  serviceRadiusKm: null,
  serviceAddressText: null,
  panLast4: null,
  aadhaarProvided: false,
  isOnline: false,
  reviewNote: null,
  interview: null,
  documents: [],
  bank: null,
  checklist: { complete: false, missing: [] },
  submittedAt: null,
  approvedAt: null,
  createdAt: "2026-11-23T00:00:00Z",
};

const complete: PanditApplication = {
  ...blank,
  fullName: "Ravi Sharma",
  dateOfBirth: "1985-04-02",
  education: [{ degree: "Shastri", institution: "BHU", year: 2006 }],
  experienceYears: 12,
  specializations: ["havan"],
  languages: ["hi"],
  serviceLocation: { latitude: 28.6, longitude: 77.2 },
  serviceRadiusKm: 25,
  panLast4: "234F",
  aadhaarProvided: true,
  documents: [doc("photo"), doc("aadhaar"), doc("pan")],
  bank: {
    accountHolder: "Ravi Sharma",
    bankName: null,
    ifsc: "SBIN0001234",
    last4: "6789",
    status: "unverified",
    statusNote: null,
    updatedAt: "2026-11-23T00:00:00Z",
  },
};

beforeEach(() => {
  vi.clearAllMocks();
});

describe("ApplyWizard", () => {
  it("sends people without a profile to the public hiring form (self-service applications are retired)", async () => {
    api.getApplication.mockRejectedValue(
      new IdentityApiError({
        status: 404,
        code: "APPLICATION_NOT_FOUND",
        message: "none",
      }),
    );
    renderWithIntl(<ApplyWizard />);
    const link = await screen.findByRole("link", { name: "Apply to become a pandit" });
    expect(link).toHaveAttribute("href", "/become-a-pandit");
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/become-a-pandit"));
    expect(api.startApplication).not.toHaveBeenCalled();
  });

  it("opens a fresh application at the first step", async () => {
    api.getApplication.mockResolvedValue(blank);
    renderWithIntl(<ApplyWizard />);
    expect(await screen.findByLabelText(/Full name/)).toBeInTheDocument();
    expect(screen.getByText("Step 1 of 7")).toBeInTheDocument();
  });

  it("resumes at the first unfinished step", async () => {
    api.getApplication.mockResolvedValue({
      ...complete,
      specializations: [],
      languages: [],
    });
    renderWithIntl(<ApplyWizard />);
    expect(await screen.findByText("Pujas you perform")).toBeInTheDocument();
    expect(screen.getByText("Step 4 of 7")).toBeInTheDocument();
  });

  it("validates the personal step before calling the API", async () => {
    api.getApplication.mockResolvedValue(blank);
    renderWithIntl(<ApplyWizard />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Save and continue" }),
    );
    expect(
      (await screen.findAllByText("This field is required.")).length,
    ).toBeGreaterThanOrEqual(2);
    expect(api.updateApplication).not.toHaveBeenCalled();
  });

  it("saves the personal step and moves to the next one", async () => {
    api.getApplication.mockResolvedValue(blank);
    api.updateApplication.mockResolvedValue({
      ...blank,
      fullName: "Ravi Sharma",
      dateOfBirth: "1985-04-02",
    });
    renderWithIntl(<ApplyWizard />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/Full name/), "Ravi Sharma");
    await user.type(screen.getByLabelText(/Date of birth/), "1985-04-02");
    await user.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() =>
      expect(api.updateApplication).toHaveBeenCalledWith({
        fullName: "Ravi Sharma",
        dateOfBirth: "1985-04-02",
        bio: null,
      }),
    );
    expect(await screen.findByLabelText(/Aadhaar number/)).toBeInTheDocument();
  });

  it("shows a translated server error and stays on the step", async () => {
    api.getApplication.mockResolvedValue(blank);
    api.updateApplication.mockRejectedValue(
      new IdentityApiError({
        status: 409,
        code: "APPLICATION_LOCKED",
        message: "locked",
      }),
    );
    renderWithIntl(<ApplyWizard />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText(/Full name/), "Ravi Sharma");
    await user.type(screen.getByLabelText(/Date of birth/), "1985-04-02");
    await user.click(screen.getByRole("button", { name: "Save and continue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "can’t be edited right now",
    );
    expect(screen.getByLabelText(/Full name/)).toBeInTheDocument();
  });

  it("rejects a bad file before uploading and uploads a good one", async () => {
    api.getApplication.mockResolvedValue({
      ...blank,
      fullName: "Ravi",
      dateOfBirth: "1985-04-02",
    });
    api.uploadDocument.mockResolvedValue(doc("photo"));
    renderWithIntl(<ApplyWizard />);
    const photo = await screen.findByTestId("doc-photo");
    const input = photo.querySelector('input[type="file"]') as HTMLInputElement;
    const user = userEvent.setup({ applyAccept: false });

    await user.upload(input, new File(["x"], "a.gif", { type: "image/gif" }));
    expect(
      await within(photo).findByText("Use a JPEG, PNG, WebP or PDF file."),
    ).toBeInTheDocument();
    expect(api.uploadDocument).not.toHaveBeenCalled();

    await user.upload(input, new File(["x"], "me.jpg", { type: "image/jpeg" }));
    await waitFor(() => expect(api.uploadDocument).toHaveBeenCalledTimes(1));
    expect(api.uploadDocument.mock.calls[0][0]).toBe("photo");
    expect(
      await within(photo).findByRole("button", { name: /Replace file/ }),
    ).toBeInTheDocument();
  });

  it("a submitted application shows the locked view, not the form", async () => {
    api.getApplication.mockResolvedValue({ ...complete, status: "documents_submitted" });
    renderWithIntl(<ApplyWizard />);
    expect(await screen.findByTestId("locked")).toBeInTheDocument();
    expect(screen.queryByLabelText(/Full name/)).not.toBeInTheDocument();
  });

  it("review: the submit button is disabled while something is missing", async () => {
    api.getApplication.mockResolvedValue({ ...complete, bank: null });
    renderWithIntl(<ApplyWizard />);
    await userEvent.click(
      await screen.findByRole("button", { name: /Review and submit/ }),
    );
    expect(screen.getByRole("button", { name: "Submit for review" })).toBeDisabled();
  });

  it("review: submits and returns to the dashboard", async () => {
    api.getApplication.mockResolvedValue(complete);
    api.submit.mockResolvedValue({ ...complete, status: "documents_submitted" });
    renderWithIntl(<ApplyWizard />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Submit for review" }),
    );
    await waitFor(() => expect(router.push).toHaveBeenCalledWith("/pandit"));
    expect(api.submit).toHaveBeenCalledTimes(1);
  });

  it("review: surfaces what the server says is missing (APPLICATION_INCOMPLETE)", async () => {
    api.getApplication.mockResolvedValue(complete);
    api.submit.mockRejectedValue(
      new IdentityApiError({
        status: 409,
        code: "APPLICATION_INCOMPLETE",
        message: "x",
        details: { missing: ["bank", "something_new"] },
      }),
    );
    renderWithIntl(<ApplyWizard />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Submit for review" }),
    );
    expect(await screen.findByText(/something_new/)).toBeInTheDocument();
    expect(router.push).not.toHaveBeenCalled();
  });

  it("review: a lock discovered at submit reloads and shows the locked view", async () => {
    api.getApplication
      .mockResolvedValueOnce(complete)
      .mockResolvedValueOnce({ ...complete, status: "documents_submitted" });
    api.submit.mockRejectedValue(
      new IdentityApiError({ status: 409, code: "APPLICATION_LOCKED", message: "x" }),
    );
    renderWithIntl(<ApplyWizard />);
    await userEvent.click(
      await screen.findByRole("button", { name: "Submit for review" }),
    );
    expect(await screen.findByTestId("locked")).toBeInTheDocument();
  });

  it("area step needs a pin; picking one fills it in", async () => {
    api.getApplication.mockResolvedValue({
      ...complete,
      serviceLocation: null,
      serviceRadiusKm: null,
    });
    api.updateApplication.mockResolvedValue(complete);
    renderWithIntl(<ApplyWizard />);
    const user = userEvent.setup();
    await user.click(await screen.findByRole("button", { name: "Save and continue" }));
    expect(await screen.findByText("Tap the map to place your pin.")).toBeInTheDocument();
    expect(api.updateApplication).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "fake map click" }));
    await user.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() =>
      expect(api.updateApplication).toHaveBeenCalledWith({
        serviceLocation: { latitude: 28.613912, longitude: 77.209 },
        serviceRadiusKm: 25,
        serviceAddressText: null,
      }),
    );
  });
});

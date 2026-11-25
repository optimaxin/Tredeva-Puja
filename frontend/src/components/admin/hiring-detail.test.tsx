import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type * as AdminHiringModule from "@/lib/api/admin-hiring";
import type { AdminHiringDetail } from "@/lib/api/admin-hiring";
import type { Permission } from "@/lib/permissions";
import { renderWithIntl } from "@/test/intl";

const api = vi.hoisted(() => ({
  get: vi.fn(),
  transition: vi.fn(),
  documentUrl: vi.fn(),
  reviewDocument: vi.fn(),
  createAccount: vi.fn(),
  resetPassword: vi.fn(),
}));
vi.mock("@/lib/api/admin-hiring", async (importOriginal) => ({
  ...(await importOriginal<typeof AdminHiringModule>()),
  adminHiringApi: api,
}));

const session = vi.hoisted(() => ({ permissions: [] as string[] }));
vi.mock("@/lib/session", () => ({
  useSession: () => ({ permissions: session.permissions, roles: ["staff"] }),
}));

import { HiringDetail } from "./hiring-detail";

const detail = (over: Partial<AdminHiringDetail> = {}): AdminHiringDetail => ({
  id: "h1",
  referenceCode: "TP-7KQ2M9",
  status: "passed",
  fullName: "Ravi Sharma",
  phone: "+91••••••3210",
  email: "r***@gmail.com",
  city: "Kanpur",
  state: "Uttar Pradesh",
  dateOfBirth: "1990-01-01",
  gender: "male",
  bio: null,
  education: [{ degree: "Shastri", institution: "BHU", year: 2012 }],
  experienceYears: 8,
  specializations: ["havan"],
  languages: ["hi"],
  travelOutsideCity: true,
  travelOutsideIndia: false,
  travelRadiusKm: 250,
  weeklyAvailability: [{ weekday: 1, start: "06:00", end: "12:00" }],
  panLast4: "234F",
  aadhaarProvided: true,
  consentAcceptedAt: "2026-11-20T05:00:00Z",
  documents: [
    {
      id: "d1",
      kind: "photo",
      mimeType: "image/png",
      sizeBytes: 100,
      review: "accepted",
      reviewNote: null,
      uploadedAt: "2026-11-20T05:00:00Z",
    },
  ],
  reviewNote: null,
  interview: null,
  checklist: { complete: true, missing: [] },
  submittedAt: "2026-11-20T05:00:00Z",
  createdAt: "2026-11-19T05:00:00Z",
  events: [
    {
      id: "e1",
      fromStatus: "interview_scheduled",
      toStatus: "passed",
      action: "pass",
      note: "Great interview",
      actorUserId: "admin-1",
      createdAt: "2026-11-22T05:00:00Z",
    },
  ],
  interviews: [],
  aadhaarDuplicate: false,
  ...over,
});

const as = (...permissions: Permission[]) => {
  session.permissions = permissions;
};

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue(detail());
  as("hiring.view");
});

describe("HiringDetail permissions", () => {
  it("a viewer sees the application but no actions, no create-account and no document link", async () => {
    renderWithIntl(<HiringDetail id="h1" />);
    expect(
      await screen.findByRole("heading", { name: "Ravi Sharma" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Create pandit account" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/don’t have permission to create accounts/),
    ).toBeInTheDocument();
    const doc = screen.getByTestId("admin-doc-d1");
    expect(
      within(doc).queryByRole("button", { name: "View document" }),
    ).not.toBeInTheDocument();
    expect(api.documentUrl).not.toHaveBeenCalled();
  });

  it("shows Create pandit account only for a passed application and hiring.accounts", async () => {
    as("hiring.view", "hiring.accounts");
    renderWithIntl(<HiringDetail id="h1" />);
    expect(
      await screen.findByRole("button", { name: "Create pandit account" }),
    ).toBeInTheDocument();
  });

  it("does not offer account creation before the applicant has passed", async () => {
    as("hiring.view", "hiring.accounts", "hiring.review");
    api.get.mockResolvedValue(detail({ status: "interview_scheduled" }));
    renderWithIntl(<HiringDetail id="h1" />);
    await screen.findByRole("heading", { name: "Ravi Sharma" });
    expect(
      screen.queryByRole("button", { name: "Create pandit account" }),
    ).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark passed" })).toBeInTheDocument();
  });

  it("offers a password reset once the account exists, to hiring.accounts only", async () => {
    api.get.mockResolvedValue(detail({ status: "account_created" }));
    as("hiring.view");
    const first = renderWithIntl(<HiringDetail id="h1" />);
    await screen.findByRole("heading", { name: "Ravi Sharma" });
    expect(
      screen.queryByRole("button", { name: "Issue a new temporary password" }),
    ).not.toBeInTheDocument();
    first.unmount();

    as("hiring.view", "hiring.accounts");
    renderWithIntl(<HiringDetail id="h1" />);
    expect(
      await screen.findByRole("button", { name: "Issue a new temporary password" }),
    ).toBeInTheDocument();
  });

  it("mints a signed document URL only when the reviewer clicks", async () => {
    as("hiring.view", "hiring.documents");
    api.documentUrl.mockResolvedValue({
      url: "https://signed.example/doc",
      expiresAt: new Date(Date.now() + 300_000).toISOString(),
    });
    const user = userEvent.setup();
    renderWithIntl(<HiringDetail id="h1" />);
    const doc = await screen.findByTestId("admin-doc-d1");
    expect(api.documentUrl).not.toHaveBeenCalled();
    await user.click(within(doc).getByRole("button", { name: "View document" }));
    expect(api.documentUrl).toHaveBeenCalledWith("h1", "d1");
    expect(
      await within(doc).findByRole("link", { name: /Open document/ }),
    ).toHaveAttribute("href", "https://signed.example/doc");
  });

  it("lists the checklist and the timeline", async () => {
    renderWithIntl(<HiringDetail id="h1" />);
    await screen.findByRole("heading", { name: "Ravi Sharma" });
    expect(
      within(screen.getByTestId("admin-checklist")).getAllByRole("listitem"),
    ).toHaveLength(15);
    expect(
      within(screen.getByTestId("timeline")).getByText("Great interview"),
    ).toBeInTheDocument();
  });

  it("shows gender and the travel answers instead of a service area", async () => {
    renderWithIntl(<HiringDetail id="h1" />);
    await screen.findByRole("heading", { name: "Ravi Sharma" });
    expect(
      screen.getByText("Gender", { selector: "dt" }).nextElementSibling,
    ).toHaveTextContent("Male");
    expect(
      screen.getByText("Travels outside city", { selector: "dt" }).nextElementSibling,
    ).toHaveTextContent("Yes");
    expect(
      screen.getByText("Travels outside India", { selector: "dt" }).nextElementSibling,
    ).toHaveTextContent("No");
    expect(
      screen.getByText("Travel radius", { selector: "dt" }).nextElementSibling,
    ).toHaveTextContent("250 km");
    expect(screen.queryByText("Service area")).not.toBeInTheDocument();
  });
});

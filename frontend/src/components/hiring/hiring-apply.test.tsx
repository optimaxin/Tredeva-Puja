import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HiringApplication } from "@/lib/api/hiring";
import { IdentityApiError } from "@/lib/api/identity";
import {
  HIRING_STORAGE_KEY,
  loadStoredHiring,
  resetHiringMemoryForTests,
  saveStoredHiring,
} from "@/lib/hiring/token-store";
import { renderWithIntl } from "@/test/intl";

const api = vi.hoisted(() => ({
  createDraft: vi.fn(),
  getMine: vi.fn(),
  update: vi.fn(),
  submit: vi.fn(),
  uploadDocument: vi.fn(),
  deleteDocument: vi.fn(),
  status: vi.fn(),
}));
vi.mock("@/lib/hiring/client", () => ({ hiringApi: api }));

import { HiringApply } from "./hiring-apply";

const app = (over: Partial<HiringApplication> = {}): HiringApplication => ({
  id: "a1",
  referenceCode: "TP-7KQ2M9",
  status: "draft",
  fullName: null,
  phone: null,
  email: null,
  city: null,
  state: null,
  dateOfBirth: null,
  gender: null,
  bio: null,
  education: [],
  experienceYears: null,
  specializations: [],
  languages: [],
  travelOutsideCity: null,
  travelOutsideIndia: null,
  travelRadiusKm: null,
  weeklyAvailability: [],
  panLast4: null,
  aadhaarProvided: false,
  consentAcceptedAt: null,
  documents: [],
  reviewNote: null,
  interview: null,
  checklist: { complete: false, missing: [] },
  submittedAt: null,
  createdAt: "2026-11-23T05:00:00Z",
  ...over,
});

const doc = (kind: "photo" | "aadhaar" | "pan") => ({
  id: `d-${kind}`,
  kind,
  mimeType: "image/png",
  sizeBytes: 10,
  review: "uploaded" as const,
  reviewNote: null,
  uploadedAt: "2026-11-23T05:00:00Z",
});

/** Everything done except the travel answers (and the schedule and consent after them). */
const upToTravel = (over: Partial<HiringApplication> = {}) =>
  app({
    fullName: "Ravi Sharma",
    phone: "+919876543210",
    email: "ravi@example.com",
    city: "Kanpur",
    state: "Uttar Pradesh",
    dateOfBirth: "1990-01-01",
    gender: "male",
    documents: [doc("photo"), doc("aadhaar"), doc("pan")],
    aadhaarProvided: true,
    panLast4: "234F",
    education: [{ degree: "Shastri", institution: "BHU", year: 2012 }],
    experienceYears: 8,
    specializations: ["havan"],
    languages: ["hi"],
    ...over,
  });

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  resetHiringMemoryForTests();
});

describe("HiringApply", () => {
  it("starts with no login: a draft is created, the token is kept in this browser, and the form opens at Contact", async () => {
    api.createDraft.mockResolvedValue({
      id: "a1",
      referenceCode: "TP-7KQ2M9",
      accessToken: "secret-token",
    });
    api.getMine.mockResolvedValue(app());
    const user = userEvent.setup();
    renderWithIntl(<HiringApply />);

    await user.click(await screen.findByRole("button", { name: "Start application" }));

    // The honeypot is sent empty; no Turnstile token because no site key is configured.
    expect(api.createDraft).toHaveBeenCalledWith({ website: "" });
    expect(await screen.findByLabelText(/Mobile number/)).toBeInTheDocument();
    expect(loadStoredHiring()).toEqual({
      id: "a1",
      referenceCode: "TP-7KQ2M9",
      accessToken: "secret-token",
    });
    expect(window.localStorage.getItem(HIRING_STORAGE_KEY)).toContain("secret-token");
  });

  it("explains a draft error (captcha) and stays on the start card", async () => {
    api.createDraft.mockRejectedValue(
      new IdentityApiError({ status: 400, code: "CAPTCHA_FAILED", message: "captcha" }),
    );
    const user = userEvent.setup();
    renderWithIntl(<HiringApply />);
    await user.click(await screen.findByRole("button", { name: "Start application" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      /confirm you are a person/,
    );
    expect(loadStoredHiring()).toBeNull();
  });

  it("resumes a saved draft at the first incomplete step", async () => {
    saveStoredHiring({ id: "a1", referenceCode: "TP-7KQ2M9", accessToken: "t" });
    api.getMine.mockResolvedValue(
      app({
        fullName: "Ravi",
        phone: "+919876543210",
        email: "ravi@example.com",
        city: "Kanpur",
        state: "Uttar Pradesh",
      }),
    );
    renderWithIntl(<HiringApply />);
    // Contact is done, so the form opens at "About you" (date of birth).
    expect(await screen.findByLabelText(/Date of birth/)).toBeInTheDocument();
    expect(screen.getByText("Step 2 of 7")).toBeInTheDocument();
  });

  it("shows the reference code after a submitted application and never the form", async () => {
    saveStoredHiring({ id: "a1", referenceCode: "TP-7KQ2M9", accessToken: "t" });
    api.getMine.mockResolvedValue(app({ status: "submitted" }));
    renderWithIntl(<HiringApply />);
    expect(await screen.findByTestId("hiring-success")).toBeInTheDocument();
    expect(screen.getByTestId("reference-code")).toHaveTextContent("TP-7KQ2M9");
    expect(screen.queryByLabelText(/Mobile number/)).not.toBeInTheDocument();
  });

  it("shows the reviewer's note when changes were requested, and lets the applicant edit", async () => {
    saveStoredHiring({ id: "a1", referenceCode: "TP-7KQ2M9", accessToken: "t" });
    api.getMine.mockResolvedValue(
      app({
        status: "changes_requested",
        reviewNote: "PAN photo is blurry",
        fullName: "Ravi",
      }),
    );
    renderWithIntl(<HiringApply />);
    expect(await screen.findByTestId("changes-note")).toHaveTextContent(
      "PAN photo is blurry",
    );
    expect(
      screen.getByRole("navigation", { name: "Application steps" }),
    ).toBeInTheDocument();
  });

  it("forgets a token the server no longer knows and offers a fresh start", async () => {
    saveStoredHiring({ id: "gone", referenceCode: "TP-OLD000", accessToken: "t" });
    api.getMine.mockRejectedValue(
      new IdentityApiError({
        status: 404,
        code: "APPLICATION_NOT_FOUND",
        message: "nope",
      }),
    );
    renderWithIntl(<HiringApply />);
    expect(
      await screen.findByRole("button", { name: "Start application" }),
    ).toBeInTheDocument();
    await waitFor(() => expect(loadStoredHiring()).toBeNull());
  });

  it("saves the contact step with a normalised phone number and moves on", async () => {
    saveStoredHiring({ id: "a1", referenceCode: "TP-7KQ2M9", accessToken: "t" });
    api.getMine.mockResolvedValue(app());
    api.update.mockResolvedValue(
      app({
        fullName: "Ravi Sharma",
        phone: "+919876543210",
        email: "ravi@example.com",
        city: "Kanpur",
        state: "Uttar Pradesh",
      }),
    );
    const user = userEvent.setup();
    renderWithIntl(<HiringApply />);

    await user.type(await screen.findByLabelText(/Full name/), "Ravi Sharma");
    await user.type(screen.getByLabelText(/Mobile number/), "98765 43210");
    await user.type(screen.getByLabelText(/Email/), " ravi@example.com ");
    await user.type(screen.getByLabelText(/City or town/), "Kanpur");
    await user.selectOptions(screen.getByLabelText(/State/), "Uttar Pradesh");
    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(api.update).toHaveBeenCalledWith({
      fullName: "Ravi Sharma",
      phone: "+919876543210",
      email: "ravi@example.com",
      city: "Kanpur",
      state: "Uttar Pradesh",
    });
    expect(await screen.findByLabelText(/Date of birth/)).toBeInTheDocument();
  });

  it("will not move on from the contact step without an email", async () => {
    saveStoredHiring({ id: "a1", referenceCode: "TP-7KQ2M9", accessToken: "t" });
    api.getMine.mockResolvedValue(app());
    const user = userEvent.setup();
    renderWithIntl(<HiringApply />);

    await user.type(await screen.findByLabelText(/Full name/), "Ravi Sharma");
    await user.type(screen.getByLabelText(/Mobile number/), "98765 43210");
    await user.type(screen.getByLabelText(/City or town/), "Kanpur");
    await user.selectOptions(screen.getByLabelText(/State/), "Uttar Pradesh");
    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(api.update).not.toHaveBeenCalled();
    expect(screen.queryByLabelText(/Date of birth/)).not.toBeInTheDocument();
  });

  it("does not save a contact step with a bad phone number", async () => {
    saveStoredHiring({ id: "a1", referenceCode: "TP-7KQ2M9", accessToken: "t" });
    api.getMine.mockResolvedValue(app());
    const user = userEvent.setup();
    renderWithIntl(<HiringApply />);
    await user.type(await screen.findByLabelText(/Full name/), "Ravi");
    await user.type(screen.getByLabelText(/Mobile number/), "12345");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(
      await screen.findByText("Enter a 10-digit Indian mobile number."),
    ).toBeInTheDocument();
    expect(api.update).not.toHaveBeenCalled();
  });

  it("will not move on from the About you step without a gender", async () => {
    saveStoredHiring({ id: "a1", referenceCode: "TP-7KQ2M9", accessToken: "t" });
    api.getMine.mockResolvedValue(
      app({
        fullName: "Ravi",
        phone: "+919876543210",
        email: "ravi@example.com",
        city: "Kanpur",
        state: "Uttar Pradesh",
      }),
    );
    const user = userEvent.setup();
    renderWithIntl(<HiringApply />);

    const dob = await screen.findByLabelText(/Date of birth/);
    await user.type(dob, "1990-01-01");
    expect(screen.getByLabelText(/Gender/)).toBeRequired();
    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(api.update).not.toHaveBeenCalled();
    expect(await screen.findByText("This field is required.")).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText(/Gender/), "female");
    api.update.mockResolvedValue(app({ dateOfBirth: "1990-01-01", gender: "female" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(api.update).toHaveBeenCalledWith({
      dateOfBirth: "1990-01-01",
      gender: "female",
      bio: null,
    });
  });

  it("marks photo, Aadhaar and PAN as required and blocks Next until each is uploaded", async () => {
    saveStoredHiring({ id: "a1", referenceCode: "TP-7KQ2M9", accessToken: "t" });
    api.getMine.mockResolvedValue(
      app({
        fullName: "Ravi",
        phone: "+919876543210",
        email: "ravi@example.com",
        city: "Kanpur",
        state: "Uttar Pradesh",
        dateOfBirth: "1990-01-01",
        gender: "male",
      }),
    );
    const user = userEvent.setup();
    renderWithIntl(<HiringApply />);

    for (const kind of ["photo", "aadhaar", "pan"]) {
      const box = await screen.findByTestId(`doc-${kind}`);
      expect(box).toHaveTextContent("Required");
    }
    // The optional certificate uploaders live on the next step and are not marked required.
    expect(screen.getByLabelText(/Aadhaar number/)).toBeRequired();
    expect(screen.getByLabelText(/PAN number|PAN/)).toBeTruthy();

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(api.update).not.toHaveBeenCalled();
    expect((await screen.findAllByText("Upload this document to continue.")).length).toBe(
      3,
    );
  });

  it("resumes at the Travel step when everything before it is done", async () => {
    saveStoredHiring({ id: "a1", referenceCode: "TP-7KQ2M9", accessToken: "t" });
    api.getMine.mockResolvedValue(upToTravel());
    renderWithIntl(<HiringApply />);
    expect(await screen.findByText(/travel outside your city/i)).toBeInTheDocument();
    expect(screen.getByText("Step 5 of 7")).toBeInTheDocument();
    expect(screen.getByTestId("travel-expenses-note")).toHaveTextContent(
      "All travel expenses will be covered by the company.",
    );
    // No map on this step.
    expect(screen.queryByText(/Tap the map/)).not.toBeInTheDocument();
  });

  it("asks for the radius only when travelling outside the city, and clears it when switched to No", async () => {
    saveStoredHiring({ id: "a1", referenceCode: "TP-7KQ2M9", accessToken: "t" });
    api.getMine.mockResolvedValue(upToTravel());
    const user = userEvent.setup();
    renderWithIntl(<HiringApply />);
    await screen.findByText(/travel outside your city/i);

    expect(screen.queryByTestId("travel-radius")).not.toBeInTheDocument();
    const cityGroup = screen.getByRole("group", { name: /travel outside your city/i });
    await user.click(within(cityGroup).getByLabelText("Yes"));
    const radius = await screen.findByLabelText(/How far are you willing to travel/);
    expect(radius).toBeRequired();
    await user.click(screen.getByRole("button", { name: "250 km" }));
    expect(radius).toHaveValue("250");

    await user.click(within(cityGroup).getByLabelText("No"));
    expect(screen.queryByTestId("travel-radius")).not.toBeInTheDocument();
    await user.click(within(cityGroup).getByLabelText("Yes"));
    expect(await screen.findByLabelText(/How far are you willing to travel/)).toHaveValue(
      "",
    );
  });

  it("will not save the Travel step until both questions are answered and a radius is given", async () => {
    saveStoredHiring({ id: "a1", referenceCode: "TP-7KQ2M9", accessToken: "t" });
    api.getMine.mockResolvedValue(upToTravel());
    const user = userEvent.setup();
    renderWithIntl(<HiringApply />);
    await screen.findByText(/travel outside your city/i);

    await user.click(screen.getByRole("button", { name: "Next" }));
    expect((await screen.findAllByText("This field is required.")).length).toBe(2);
    expect(api.update).not.toHaveBeenCalled();

    const cityGroup = screen.getByRole("group", { name: /travel outside your city/i });
    const indiaGroup = screen.getByRole("group", { name: /outside India/i });
    await user.click(within(cityGroup).getByLabelText("Yes"));
    await user.click(within(indiaGroup).getByLabelText("No"));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(api.update).not.toHaveBeenCalled();
    expect(await screen.findByText("This field is required.")).toBeInTheDocument();

    await user.type(screen.getByLabelText(/How far are you willing to travel/), "5000");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(
      await screen.findByText("Enter a whole number of kilometres from 1 to 3000."),
    ).toBeInTheDocument();
    expect(api.update).not.toHaveBeenCalled();
  });

  it("saves the Travel step with booleans and the radius, then moves to the schedule", async () => {
    saveStoredHiring({ id: "a1", referenceCode: "TP-7KQ2M9", accessToken: "t" });
    api.getMine.mockResolvedValue(upToTravel());
    api.update.mockResolvedValue(
      upToTravel({
        travelOutsideCity: true,
        travelOutsideIndia: false,
        travelRadiusKm: 100,
      }),
    );
    const user = userEvent.setup();
    renderWithIntl(<HiringApply />);
    await screen.findByText(/travel outside your city/i);

    await user.click(
      within(
        screen.getByRole("group", { name: /travel outside your city/i }),
      ).getByLabelText("Yes"),
    );
    await user.click(
      within(screen.getByRole("group", { name: /outside India/i })).getByLabelText("No"),
    );
    await user.type(screen.getByLabelText(/How far are you willing to travel/), "100");
    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(api.update).toHaveBeenCalledWith({
      travelOutsideCity: true,
      travelOutsideIndia: false,
      travelRadiusKm: 100,
    });
    expect(await screen.findByText("Step 6 of 7")).toBeInTheDocument();
  });

  it("sends a null radius when the applicant will not travel outside the city", async () => {
    saveStoredHiring({ id: "a1", referenceCode: "TP-7KQ2M9", accessToken: "t" });
    api.getMine.mockResolvedValue(upToTravel());
    api.update.mockResolvedValue(
      upToTravel({
        travelOutsideCity: false,
        travelOutsideIndia: true,
        travelRadiusKm: null,
      }),
    );
    const user = userEvent.setup();
    renderWithIntl(<HiringApply />);
    await screen.findByText(/travel outside your city/i);

    await user.click(
      within(
        screen.getByRole("group", { name: /travel outside your city/i }),
      ).getByLabelText("No"),
    );
    await user.click(
      within(screen.getByRole("group", { name: /outside India/i })).getByLabelText("Yes"),
    );
    await user.click(screen.getByRole("button", { name: "Next" }));

    expect(api.update).toHaveBeenCalledWith({
      travelOutsideCity: false,
      travelOutsideIndia: true,
      travelRadiusKm: null,
    });
  });
});

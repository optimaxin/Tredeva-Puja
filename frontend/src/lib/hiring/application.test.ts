import { describe, expect, it } from "vitest";
import en from "../../../messages/en.json";
import hi from "../../../messages/hi.json";
import type { DocumentSummary } from "@/lib/api/pandit";
import {
  computeMissing,
  contactPayload,
  firstIncompleteStep,
  HIRING_CHECKLIST_KEYS,
  HIRING_STEPS,
  isHiringEditable,
  normaliseMissing,
  normalisePhone,
  STEP_FOR_ITEM,
  validateConsent,
  validateContact,
  validatePersonal,
  validateSchedule,
  type HiringChecklistSource,
} from "./application";

const doc = (
  kind: DocumentSummary["kind"],
  review: DocumentSummary["review"] = "uploaded",
): DocumentSummary => ({
  id: `d-${kind}`,
  kind,
  mimeType: "image/png",
  sizeBytes: 10,
  review,
  reviewNote: null,
  uploadedAt: "2026-11-23T05:00:00Z",
});

const complete: HiringChecklistSource = {
  fullName: "Ravi Sharma",
  phone: "+919876543210",
  dateOfBirth: "1990-01-01",
  documents: [doc("photo"), doc("aadhaar"), doc("pan")],
  aadhaarProvided: true,
  panLast4: "234F",
  education: [{ degree: "Shastri", institution: "BHU", year: 2012 }],
  experienceYears: 8,
  specializations: ["havan"],
  languages: ["hi"],
  serviceLocation: { latitude: 28.6, longitude: 77.2 },
  serviceRadiusKm: 25,
  weeklyAvailability: [{ weekday: 1, start: "06:00", end: "12:00" }],
  consentAcceptedAt: "2026-11-23T05:00:00Z",
};

describe("checklist", () => {
  it("uses exactly the keys the API sends", () => {
    expect([...HIRING_CHECKLIST_KEYS]).toEqual([
      "fullName",
      "phone",
      "dateOfBirth",
      "photo",
      "aadhaar",
      "pan",
      "education",
      "experience",
      "specializations",
      "languages",
      "serviceArea",
      "schedule",
      "consent",
    ]);
  });

  it("is empty for a complete application", () => {
    expect(computeMissing(complete)).toEqual([]);
  });

  it("flags every missing piece", () => {
    const empty: HiringChecklistSource = {
      ...complete,
      fullName: " ",
      phone: null,
      dateOfBirth: null,
      documents: [],
      aadhaarProvided: false,
      panLast4: null,
      education: [],
      experienceYears: null,
      specializations: [],
      languages: [],
      serviceLocation: null,
      serviceRadiusKm: null,
      weeklyAvailability: [],
      consentAcceptedAt: null,
    };
    expect(computeMissing(empty)).toEqual([...HIRING_CHECKLIST_KEYS]);
  });

  it("needs both the number and the document for Aadhaar and PAN, and ignores rejected files", () => {
    expect(computeMissing({ ...complete, aadhaarProvided: false })).toEqual(["aadhaar"]);
    expect(computeMissing({ ...complete, panLast4: null })).toEqual(["pan"]);
    expect(
      computeMissing({
        ...complete,
        documents: [doc("photo", "rejected"), doc("aadhaar"), doc("pan")],
      }),
    ).toEqual(["photo"]);
  });

  it("maps every item to a step, and every step except review owns something", () => {
    for (const key of HIRING_CHECKLIST_KEYS) {
      expect(HIRING_STEPS).toContain(STEP_FOR_ITEM[key]);
    }
    for (const step of HIRING_STEPS) {
      expect(Object.values(STEP_FOR_ITEM)).toContain(step);
    }
  });

  it("resumes at the first step with something missing", () => {
    expect(firstIncompleteStep([])).toBe("review");
    expect(firstIncompleteStep(["consent"])).toBe("review");
    expect(firstIncompleteStep(["languages", "photo"])).toBe("documents");
    expect(firstIncompleteStep(["fullName", "schedule"])).toBe("contact");
    expect(firstIncompleteStep(["serviceArea"])).toBe("area");
  });

  it("keeps known server keys and returns the unknown ones as they are", () => {
    expect(normaliseMissing(["pan", "photo", "somethingNew"])).toEqual({
      keys: ["photo", "pan"],
      unknown: ["somethingNew"],
    });
  });

  it("has an English and Hindi label for every checklist key and step", () => {
    for (const messages of [en, hi]) {
      for (const key of HIRING_CHECKLIST_KEYS) {
        expect(
          (messages.hiring.form.review.items as Record<string, string>)[key],
          key,
        ).toBeTruthy();
        expect(
          (messages.admin.hiringDetail.items as Record<string, string>)[key],
          key,
        ).toBeTruthy();
      }
      for (const step of HIRING_STEPS) {
        expect(
          (messages.hiring.form.steps as Record<string, string>)[step],
          step,
        ).toBeTruthy();
      }
    }
  });
});

describe("editable states", () => {
  it("the applicant edits only while draft or changes requested", () => {
    expect(isHiringEditable("draft")).toBe(true);
    expect(isHiringEditable("changes_requested")).toBe(true);
    for (const s of [
      "submitted",
      "interview_scheduled",
      "passed",
      "rejected",
      "account_created",
    ] as const) {
      expect(isHiringEditable(s)).toBe(false);
    }
  });
});

describe("phone numbers", () => {
  it("normalises Indian numbers to E.164", () => {
    for (const input of [
      "98765 43210",
      "09876543210",
      "+91 98765-43210",
      "919876543210",
      "+919876543210",
    ]) {
      expect(normalisePhone(input), input).toBe("+919876543210");
    }
  });

  it("accepts other international numbers only with a plus", () => {
    expect(normalisePhone("+44 7911 123456")).toBe("+447911123456");
    expect(normalisePhone("447911123456")).toBeNull();
  });

  it("rejects things that are not phone numbers", () => {
    for (const input of ["", "12345", "5876543210", "abc", "+91 12345 67890"]) {
      expect(normalisePhone(input), input).toBeNull();
    }
  });
});

describe("contact validation", () => {
  const ok = {
    fullName: "Ravi",
    phone: "9876543210",
    email: "",
    city: "Kanpur",
    state: "Uttar Pradesh",
  };

  it("accepts a good contact step and builds the payload", () => {
    expect(validateContact(ok)).toEqual({});
    expect(contactPayload({ ...ok, email: " r@x.in " })).toEqual({
      fullName: "Ravi",
      phone: "+919876543210",
      email: "r@x.in",
      city: "Kanpur",
      state: "Uttar Pradesh",
    });
    expect(contactPayload(ok).email).toBeNull();
  });

  it("reports each problem", () => {
    expect(
      validateContact({ fullName: "", phone: "", email: "", city: "", state: "" }),
    ).toEqual({
      fullName: "required",
      phone: "required",
      city: "required",
      state: "required",
    });
    expect(
      validateContact({ ...ok, phone: "123", email: "nope", state: "Atlantis" }),
    ).toEqual({
      phone: "phone",
      email: "email",
      state: "required",
    });
  });
});

describe("personal, schedule and consent", () => {
  const today = new Date("2026-11-23T00:00:00Z");

  it("checks the date of birth and the age range", () => {
    expect(validatePersonal({ dateOfBirth: "", gender: "", bio: "" }, today)).toEqual({
      dateOfBirth: "required",
    });
    expect(
      validatePersonal({ dateOfBirth: "2015-01-01", gender: "", bio: "" }, today),
    ).toEqual({
      dateOfBirth: "ageRange",
    });
    expect(
      validatePersonal({ dateOfBirth: "1990-02-30", gender: "", bio: "" }, today),
    ).toEqual({
      dateOfBirth: "invalidDate",
    });
    expect(
      validatePersonal({ dateOfBirth: "1990-01-01", gender: "male", bio: "" }, today),
    ).toEqual({});
  });

  it("needs at least one valid weekly window", () => {
    expect(validateSchedule([])).toEqual({ ok: false, reason: "empty" });
    expect(validateSchedule([{ weekday: 1, start: "06:00", end: "12:00" }])).toEqual({
      ok: true,
    });
    expect(validateSchedule([{ weekday: 2, start: "12:00", end: "06:00" }])).toEqual({
      ok: false,
      reason: "range",
      weekday: 2,
    });
  });

  it("requires consent", () => {
    expect(validateConsent(false)).toBe("required");
    expect(validateConsent(true)).toBeNull();
  });
});

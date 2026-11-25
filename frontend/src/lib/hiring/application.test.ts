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
  isTravelAnswered,
  normaliseMissing,
  normalisePhone,
  STEP_FOR_ITEM,
  travelFromApp,
  travelPayload,
  validateConsent,
  validateContact,
  validatePersonal,
  validateSchedule,
  validateTravel,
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
  email: "ravi@example.com",
  dateOfBirth: "1990-01-01",
  gender: "male",
  documents: [doc("photo"), doc("aadhaar"), doc("pan")],
  aadhaarProvided: true,
  panLast4: "234F",
  education: [{ degree: "Shastri", institution: "BHU", year: 2012 }],
  experienceYears: 8,
  specializations: ["havan"],
  languages: ["hi"],
  travelOutsideCity: true,
  travelOutsideIndia: false,
  travelRadiusKm: 100,
  weeklyAvailability: [{ weekday: 1, start: "06:00", end: "12:00" }],
  consentAcceptedAt: "2026-11-23T05:00:00Z",
};

describe("checklist", () => {
  it("uses exactly the keys the API sends", () => {
    expect([...HIRING_CHECKLIST_KEYS]).toEqual([
      "fullName",
      "phone",
      "email",
      "dateOfBirth",
      "gender",
      "photo",
      "aadhaar",
      "pan",
      "education",
      "experience",
      "specializations",
      "languages",
      "travel",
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
      email: null,
      dateOfBirth: null,
      gender: null,
      documents: [],
      aadhaarProvided: false,
      panLast4: null,
      education: [],
      experienceYears: null,
      specializations: [],
      languages: [],
      travelOutsideCity: null,
      travelOutsideIndia: null,
      travelRadiusKm: null,
      weeklyAvailability: [],
      consentAcceptedAt: null,
    };
    expect(computeMissing(empty)).toEqual([...HIRING_CHECKLIST_KEYS]);
  });

  it("gender is mandatory", () => {
    expect(computeMissing({ ...complete, gender: null })).toEqual(["gender"]);
  });

  it("travel needs both answers, and a radius only when travelling outside the city", () => {
    const only = (k: Partial<HiringChecklistSource>) =>
      computeMissing({ ...complete, ...k });
    expect(only({ travelOutsideCity: null })).toEqual(["travel"]);
    expect(only({ travelOutsideIndia: null })).toEqual(["travel"]);
    expect(only({ travelOutsideCity: true, travelRadiusKm: null })).toEqual(["travel"]);
    expect(only({ travelOutsideCity: false, travelRadiusKm: null })).toEqual([]);
    expect(only({ travelOutsideCity: true, travelRadiusKm: 25 })).toEqual([]);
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
    expect(firstIncompleteStep(["travel"])).toBe("travel");
    expect(firstIncompleteStep(["gender"])).toBe("personal");
    expect(firstIncompleteStep(["travel", "schedule"])).toBe("travel");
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
    email: "ravi@example.com",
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
    expect(contactPayload(ok).email).toBe("ravi@example.com");
  });

  it("reports each problem", () => {
    expect(
      validateContact({ fullName: "", phone: "", email: "", city: "", state: "" }),
    ).toEqual({
      fullName: "required",
      phone: "required",
      email: "required",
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
    expect(validatePersonal({ dateOfBirth: "", gender: "male", bio: "" }, today)).toEqual(
      {
        dateOfBirth: "required",
      },
    );
    expect(
      validatePersonal({ dateOfBirth: "2015-01-01", gender: "male", bio: "" }, today),
    ).toEqual({
      dateOfBirth: "ageRange",
    });
    expect(
      validatePersonal({ dateOfBirth: "1990-02-30", gender: "male", bio: "" }, today),
    ).toEqual({
      dateOfBirth: "invalidDate",
    });
    expect(
      validatePersonal({ dateOfBirth: "1990-01-01", gender: "male", bio: "" }, today),
    ).toEqual({});
  });

  it("requires a gender", () => {
    expect(
      validatePersonal({ dateOfBirth: "1990-01-01", gender: "", bio: "" }, today),
    ).toEqual({ gender: "required" });
    for (const gender of ["male", "female", "other"] as const) {
      expect(
        validatePersonal({ dateOfBirth: "1990-01-01", gender, bio: "" }, today),
      ).toEqual({});
    }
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

describe("travel step", () => {
  const ok = { outsideCity: "yes", outsideIndia: "no", radiusKm: "100" } as const;

  it("accepts a complete answer", () => {
    expect(validateTravel(ok)).toEqual({});
    expect(
      validateTravel({ outsideCity: "no", outsideIndia: "yes", radiusKm: "" }),
    ).toEqual({});
  });

  it("requires both yes/no answers", () => {
    expect(validateTravel({ outsideCity: "", outsideIndia: "", radiusKm: "" })).toEqual({
      outsideCity: "required",
      outsideIndia: "required",
    });
    expect(validateTravel({ ...ok, outsideIndia: "" })).toEqual({
      outsideIndia: "required",
    });
  });

  it("requires a radius of 1 to 3000 whole km when travelling outside the city", () => {
    expect(validateTravel({ ...ok, radiusKm: "" })).toEqual({ radiusKm: "required" });
    expect(validateTravel({ ...ok, radiusKm: "  " })).toEqual({ radiusKm: "required" });
    for (const bad of ["0", "3001", "-5", "12.5", "abc", "1e3", "99999"]) {
      expect(validateTravel({ ...ok, radiusKm: bad }), bad).toEqual({
        radiusKm: "travelRadius",
      });
    }
    for (const good of ["1", "25", "1000", "3000"]) {
      expect(validateTravel({ ...ok, radiusKm: good }), good).toEqual({});
    }
  });

  it("ignores the radius when not travelling outside the city", () => {
    expect(
      validateTravel({ outsideCity: "no", outsideIndia: "no", radiusKm: "nonsense" }),
    ).toEqual({});
  });

  it("sends booleans and a null radius when outside-city is no", () => {
    expect(travelPayload(ok)).toEqual({
      travelOutsideCity: true,
      travelOutsideIndia: false,
      travelRadiusKm: 100,
    });
    expect(
      travelPayload({ outsideCity: "no", outsideIndia: "yes", radiusKm: "100" }),
    ).toEqual({
      travelOutsideCity: false,
      travelOutsideIndia: true,
      travelRadiusKm: null,
    });
  });

  it("never sends the old service-area fields", () => {
    const payload = travelPayload(ok);
    expect(Object.keys(payload).sort()).toEqual([
      "travelOutsideCity",
      "travelOutsideIndia",
      "travelRadiusKm",
    ]);
  });

  it("reads saved answers back into the form", () => {
    const app = {
      travelOutsideCity: true,
      travelOutsideIndia: false,
      travelRadiusKm: 250,
    } as Parameters<typeof travelFromApp>[0];
    expect(travelFromApp(app)).toEqual({
      outsideCity: "yes",
      outsideIndia: "no",
      radiusKm: "250",
    });
    expect(
      travelFromApp({
        travelOutsideCity: null,
        travelOutsideIndia: null,
        travelRadiusKm: null,
      } as Parameters<typeof travelFromApp>[0]),
    ).toEqual({ outsideCity: "", outsideIndia: "", radiusKm: "" });
  });

  it("isTravelAnswered mirrors the server rule", () => {
    expect(
      isTravelAnswered({
        travelOutsideCity: null,
        travelOutsideIndia: true,
        travelRadiusKm: null,
      }),
    ).toBe(false);
    expect(
      isTravelAnswered({
        travelOutsideCity: true,
        travelOutsideIndia: true,
        travelRadiusKm: null,
      }),
    ).toBe(false);
    expect(
      isTravelAnswered({
        travelOutsideCity: false,
        travelOutsideIndia: false,
        travelRadiusKm: null,
      }),
    ).toBe(true);
  });
});

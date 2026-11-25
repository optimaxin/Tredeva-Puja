/**
 * Pure logic for the public hiring form: steps, the checklist (same keys as the API), form
 * values <-> API payloads and validation. Validators return a map of field -> message key under
 * `hiring.errors.*` (falling back to `pandit.apply.errors.*` keys that share a meaning).
 */
import type { DocumentSummary } from "@/lib/api/pandit";
import type {
  HiringApplication,
  HiringStatus,
  UpdateHiringInput,
} from "@/lib/api/hiring";
import { INDIA_STATES } from "@/lib/india-states";
import type { DocumentKind } from "@/lib/pandit-constants";
import { LIMITS } from "@/lib/pandit-constants";
import {
  ageOn,
  validateEducation,
  validateExpertise,
  validateIdentity,
  type EducationValues,
  type IdentityValues,
} from "@/lib/pandit/application";
import { validateWeekly, type WeeklyProblem } from "@/lib/pandit/availability";

export {
  educationPayload,
  hasErrors,
  identityPayload,
  checkFile,
} from "@/lib/pandit/application";
export type { EducationValues, IdentityValues };

// ---------------------------------------------------------------------------------------
// Steps and checklist
// ---------------------------------------------------------------------------------------

export const HIRING_STEPS = [
  "contact",
  "personal",
  "documents",
  "professional",
  "travel",
  "schedule",
  "review",
] as const;
export type HiringStep = (typeof HIRING_STEPS)[number];

/** The exact keys of `checklist.missing` / `APPLICATION_INCOMPLETE.details.missing`. */
export const HIRING_CHECKLIST_KEYS = [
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
] as const;
export type HiringChecklistKey = (typeof HIRING_CHECKLIST_KEYS)[number];

export const STEP_FOR_ITEM: Record<HiringChecklistKey, HiringStep> = {
  fullName: "contact",
  phone: "contact",
  email: "contact",
  dateOfBirth: "personal",
  gender: "personal",
  photo: "documents",
  aadhaar: "documents",
  pan: "documents",
  education: "professional",
  experience: "professional",
  specializations: "professional",
  languages: "professional",
  travel: "travel",
  schedule: "schedule",
  consent: "review",
};

const hasDoc = (docs: readonly DocumentSummary[], kind: DocumentKind) =>
  docs.some((d) => d.kind === kind && d.review !== "rejected");

export type HiringChecklistSource = Pick<
  HiringApplication,
  | "fullName"
  | "phone"
  | "email"
  | "dateOfBirth"
  | "gender"
  | "documents"
  | "aadhaarProvided"
  | "panLast4"
  | "education"
  | "experienceYears"
  | "specializations"
  | "languages"
  | "travelOutsideCity"
  | "travelOutsideIndia"
  | "travelRadiusKm"
  | "weeklyAvailability"
  | "consentAcceptedAt"
>;

/** Same rules as POST /hiring/applications/me/submit. */
export function computeMissing(app: HiringChecklistSource): HiringChecklistKey[] {
  const missing: HiringChecklistKey[] = [];
  if (!app.fullName?.trim()) missing.push("fullName");
  if (!app.phone) missing.push("phone");
  if (!app.email) missing.push("email");
  if (!app.dateOfBirth) missing.push("dateOfBirth");
  if (!app.gender) missing.push("gender");
  if (!hasDoc(app.documents, "photo")) missing.push("photo");
  if (!hasDoc(app.documents, "aadhaar") || !app.aadhaarProvided) missing.push("aadhaar");
  if (!hasDoc(app.documents, "pan") || !app.panLast4) missing.push("pan");
  if (app.education.length < 1) missing.push("education");
  if (app.experienceYears === null) missing.push("experience");
  if (app.specializations.length < 1) missing.push("specializations");
  if (app.languages.length < 1) missing.push("languages");
  if (!isTravelAnswered(app)) missing.push("travel");
  if (app.weeklyAvailability.length < 1) missing.push("schedule");
  if (!app.consentAcceptedAt) missing.push("consent");
  return missing;
}

/** Keeps only keys the form knows; anything else is returned in `unknown` and shown as is. */
export function normaliseMissing(raw: readonly string[]): {
  keys: HiringChecklistKey[];
  unknown: string[];
} {
  const known = new Set<string>(HIRING_CHECKLIST_KEYS);
  const keys = HIRING_CHECKLIST_KEYS.filter((k) => raw.includes(k));
  return { keys, unknown: raw.filter((k) => !known.has(k)) };
}

/** First step with something missing; "review" when complete. Used to resume a draft. */
export function firstIncompleteStep(missing: readonly HiringChecklistKey[]): HiringStep {
  for (const step of HIRING_STEPS) {
    if (missing.some((key) => STEP_FOR_ITEM[key] === step && step !== "review")) {
      return step;
    }
  }
  return "review";
}

/** The applicant can edit only in these states. */
export const isHiringEditable = (status: HiringStatus) =>
  status === "draft" || status === "changes_requested";

// ---------------------------------------------------------------------------------------
// Contact
// ---------------------------------------------------------------------------------------

export interface ContactValues {
  fullName: string;
  phone: string;
  email: string;
  city: string;
  state: string;
}

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Turns what people type into E.164: "98765 43210", "09876543210", "+91 98765 43210" all become
 * "+919876543210". Other international numbers must start with "+". Returns null when invalid.
 */
export function normalisePhone(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const international = trimmed.startsWith("+");
  const digits = trimmed.replace(/\D/g, "");
  if (international) {
    if (digits.startsWith("91")) {
      const national = digits.slice(2);
      return /^[6-9]\d{9}$/.test(national) ? `+91${national}` : null;
    }
    return /^[1-9]\d{7,14}$/.test(digits) ? `+${digits}` : null;
  }
  const national =
    digits.length === 12 && digits.startsWith("91") ? digits.slice(2) : digits;
  const local =
    national.length === 11 && national.startsWith("0") ? national.slice(1) : national;
  return /^[6-9]\d{9}$/.test(local) ? `+91${local}` : null;
}

export const contactFromApp = (app: HiringApplication): ContactValues => ({
  fullName: app.fullName ?? "",
  phone: app.phone ?? "",
  email: app.email ?? "",
  city: app.city ?? "",
  state: app.state ?? "",
});

export function validateContact(
  v: ContactValues,
): Partial<Record<keyof ContactValues, string>> {
  const e: Partial<Record<keyof ContactValues, string>> = {};
  const name = v.fullName.trim();
  if (!name) e.fullName = "required";
  else if (name.length > LIMITS.fullName) e.fullName = "tooLong";
  if (!v.phone.trim()) e.phone = "required";
  else if (!normalisePhone(v.phone)) e.phone = "phone";
  const email = v.email.trim();
  if (!email) e.email = "required";
  else if (!EMAIL_PATTERN.test(email)) e.email = "email";
  else if (email.length > 160) e.email = "tooLong";
  const city = v.city.trim();
  if (!city) e.city = "required";
  else if (city.length > 80) e.city = "tooLong";
  if (!v.state) e.state = "required";
  else if (!(INDIA_STATES as readonly string[]).includes(v.state)) e.state = "required";
  return e;
}

export function contactPayload(v: ContactValues): UpdateHiringInput {
  return {
    fullName: v.fullName.trim(),
    phone: normalisePhone(v.phone) ?? v.phone.trim(),
    email: v.email.trim(),
    city: v.city.trim(),
    state: v.state,
  };
}

// ---------------------------------------------------------------------------------------
// Personal (date of birth, gender, bio)
// ---------------------------------------------------------------------------------------

export interface PersonalValues {
  dateOfBirth: string;
  gender: "" | "male" | "female" | "other";
  bio: string;
}

export const personalFromApp = (app: HiringApplication): PersonalValues => ({
  dateOfBirth: app.dateOfBirth ?? "",
  gender: app.gender ?? "",
  bio: app.bio ?? "",
});

export function validatePersonal(
  v: PersonalValues,
  today: Date = new Date(),
): Partial<Record<keyof PersonalValues, string>> {
  const e: Partial<Record<keyof PersonalValues, string>> = {};
  if (!v.dateOfBirth) e.dateOfBirth = "required";
  else {
    const age = ageOn(v.dateOfBirth, today);
    if (age === null) e.dateOfBirth = "invalidDate";
    else if (age < 18 || age > 90) e.dateOfBirth = "ageRange";
  }
  if (!v.gender) e.gender = "required";
  if (v.bio.length > LIMITS.bio) e.bio = "tooLong";
  return e;
}

export function personalPayload(v: PersonalValues): UpdateHiringInput {
  return {
    dateOfBirth: v.dateOfBirth,
    ...(v.gender ? { gender: v.gender } : {}),
    bio: v.bio.trim() === "" ? null : v.bio.trim(),
  };
}

// ---------------------------------------------------------------------------------------
// Documents + identity numbers, professional: reuse the pandit validators
// ---------------------------------------------------------------------------------------

export { validateIdentity, validateEducation, validateExpertise };

export const educationFromApp = (app: HiringApplication): EducationValues => ({
  entries: app.education.map((e) => ({
    degree: e.degree,
    institution: e.institution,
    year: String(e.year),
  })),
  experienceYears: app.experienceYears === null ? "" : String(app.experienceYears),
});

// ---------------------------------------------------------------------------------------
// Travel: outside the city / outside India / how far (replaces the old map + radius step)
// ---------------------------------------------------------------------------------------

export const TRAVEL_RADIUS_MIN = 1;
export const TRAVEL_RADIUS_MAX = 3000;
/** Quick picks shown next to the radius input (km). */
export const TRAVEL_RADIUS_CHOICES = [25, 50, 100, 250, 500, 1000] as const;

export type YesNo = "" | "yes" | "no";

export interface TravelValues {
  outsideCity: YesNo;
  outsideIndia: YesNo;
  /** Typed text; only meaningful while `outsideCity` is "yes". */
  radiusKm: string;
}

const toYesNo = (v: boolean | null): YesNo => (v === null ? "" : v ? "yes" : "no");

export const travelFromApp = (app: HiringApplication): TravelValues => ({
  outsideCity: toYesNo(app.travelOutsideCity),
  outsideIndia: toYesNo(app.travelOutsideIndia),
  radiusKm: app.travelRadiusKm === null ? "" : String(app.travelRadiusKm),
});

/** Same rule as the API: both questions answered, and a radius whenever "outside city" is yes. */
export function isTravelAnswered(
  app: Pick<
    HiringApplication,
    "travelOutsideCity" | "travelOutsideIndia" | "travelRadiusKm"
  >,
): boolean {
  if (app.travelOutsideCity === null || app.travelOutsideIndia === null) return false;
  return app.travelOutsideCity ? app.travelRadiusKm !== null : true;
}

const WHOLE_NUMBER = /^[0-9]{1,4}$/;

export function validateTravel(
  v: TravelValues,
): Partial<Record<keyof TravelValues, string>> {
  const e: Partial<Record<keyof TravelValues, string>> = {};
  if (!v.outsideCity) e.outsideCity = "required";
  if (!v.outsideIndia) e.outsideIndia = "required";
  if (v.outsideCity === "yes") {
    const text = v.radiusKm.trim();
    const n = Number(text);
    if (!text) e.radiusKm = "required";
    else if (!WHOLE_NUMBER.test(text) || n < TRAVEL_RADIUS_MIN || n > TRAVEL_RADIUS_MAX) {
      e.radiusKm = "travelRadius";
    }
  }
  return e;
}

/** The radius is dropped (sent as null) whenever the applicant will not leave the city. */
export function travelPayload(v: TravelValues): UpdateHiringInput {
  const outsideCity = v.outsideCity === "yes";
  return {
    travelOutsideCity: outsideCity,
    travelOutsideIndia: v.outsideIndia === "yes",
    travelRadiusKm: outsideCity ? Number(v.radiusKm.trim()) : null,
  };
}

// ---------------------------------------------------------------------------------------
// Weekly schedule
// ---------------------------------------------------------------------------------------

export function schedulePayload(
  windows: HiringApplication["weeklyAvailability"],
): UpdateHiringInput {
  return { weeklyAvailability: windows };
}

export type ScheduleResult =
  | { ok: true }
  | { ok: false; reason: "empty" }
  | { ok: false; reason: WeeklyProblem; weekday: number };

export function validateSchedule(
  windows: HiringApplication["weeklyAvailability"],
): ScheduleResult {
  if (windows.length === 0) return { ok: false, reason: "empty" };
  const found = validateWeekly(windows);
  return found
    ? { ok: false, reason: found.problem, weekday: found.weekday }
    : { ok: true };
}

// ---------------------------------------------------------------------------------------
// Review / consent
// ---------------------------------------------------------------------------------------

export function validateConsent(accepted: boolean): "required" | null {
  return accepted ? null : "required";
}

/** What the success screen and the status page show for each status. */
export const STATUS_TONE: Record<
  HiringStatus,
  "neutral" | "gold" | "success" | "error" | "warning"
> = {
  draft: "neutral",
  submitted: "gold",
  changes_requested: "warning",
  interview_scheduled: "gold",
  passed: "success",
  rejected: "error",
  account_created: "success",
};

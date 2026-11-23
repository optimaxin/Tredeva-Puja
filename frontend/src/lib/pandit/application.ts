import {
  AADHAAR_PATTERN,
  ACCEPTED_MIME_TYPES,
  IFSC_PATTERN,
  LANGUAGES,
  LIMITS,
  MAX_DOCUMENT_BYTES,
  PAN_PATTERN,
  SPECIALIZATIONS,
  type DocumentKind,
} from "@/lib/pandit-constants";
import type {
  BankInput,
  EducationEntry,
  PanditApplication,
  UpdateApplicationInput,
} from "@/lib/api/pandit";

// ---------------------------------------------------------------------------------------
// Steps and checklist
// ---------------------------------------------------------------------------------------

export const WIZARD_STEPS = [
  "personal",
  "identity",
  "experience",
  "expertise",
  "area",
  "bank",
  "review",
] as const;
export type WizardStep = (typeof WIZARD_STEPS)[number];

export const CHECKLIST_KEYS = [
  "fullName",
  "dateOfBirth",
  "photo",
  "aadhaar",
  "pan",
  "education",
  "experience",
  "specializations",
  "languages",
  "serviceArea",
  "bank",
] as const;
export type ChecklistKey = (typeof CHECKLIST_KEYS)[number];

/** The step where each checklist item is filled in. */
export const STEP_FOR_ITEM: Record<ChecklistKey, WizardStep> = {
  fullName: "personal",
  dateOfBirth: "personal",
  photo: "personal",
  aadhaar: "identity",
  pan: "identity",
  education: "experience",
  experience: "experience",
  specializations: "expertise",
  languages: "expertise",
  serviceArea: "area",
  bank: "bank",
};

const hasDoc = (app: Pick<PanditApplication, "documents">, kind: DocumentKind) =>
  app.documents.some((d) => d.kind === kind && d.review !== "rejected");

/** Same rules as POST /pandit/application/submit (contract "Completeness"). */
export type ChecklistSource = Pick<
  PanditApplication,
  | "fullName"
  | "dateOfBirth"
  | "documents"
  | "aadhaarProvided"
  | "panLast4"
  | "education"
  | "experienceYears"
  | "specializations"
  | "languages"
  | "serviceLocation"
  | "serviceRadiusKm"
> & { bank: unknown };

export function computeMissing(app: ChecklistSource): ChecklistKey[] {
  const missing: ChecklistKey[] = [];
  if (!app.fullName?.trim()) missing.push("fullName");
  if (!app.dateOfBirth) missing.push("dateOfBirth");
  if (!hasDoc(app, "photo")) missing.push("photo");
  if (!hasDoc(app, "aadhaar") || !app.aadhaarProvided) missing.push("aadhaar");
  if (!hasDoc(app, "pan") || !app.panLast4) missing.push("pan");
  if (app.education.length < 1) missing.push("education");
  if (app.experienceYears === null) missing.push("experience");
  if (app.specializations.length < 1) missing.push("specializations");
  if (app.languages.length < 1) missing.push("languages");
  if (!app.serviceLocation || app.serviceRadiusKm === null) missing.push("serviceArea");
  if (!app.bank) missing.push("bank");
  return missing;
}

/**
 * The server returns `checklist.missing` as free identifiers. Map them onto our keys by
 * loose matching so APPLICATION_INCOMPLETE can point at the right step; unknown ones are
 * returned as-is (shown verbatim).
 */
export function normaliseMissing(raw: readonly string[]): {
  keys: ChecklistKey[];
  unknown: string[];
} {
  const keys = new Set<ChecklistKey>();
  const unknown: string[] = [];
  const rules: [RegExp, ChecklistKey][] = [
    [/full.?name|^name$/i, "fullName"],
    [/birth|dob/i, "dateOfBirth"],
    [/photo/i, "photo"],
    [/aadhaar|aadhar/i, "aadhaar"],
    [/\bpan\b|^pan/i, "pan"],
    [/education/i, "education"],
    [/experience/i, "experience"],
    [/special/i, "specializations"],
    [/language/i, "languages"],
    [/service|location|radius|area/i, "serviceArea"],
    [/bank/i, "bank"],
  ];
  for (const item of raw) {
    const rule = rules.find(([re]) => re.test(item));
    if (rule) keys.add(rule[1]);
    else unknown.push(item);
  }
  return { keys: [...keys], unknown };
}

/** First step that still has something missing; "review" when complete. Used to resume. */
export function firstIncompleteStep(app: PanditApplication): WizardStep {
  const missing = computeMissing(app);
  for (const step of WIZARD_STEPS) {
    if (missing.some((key) => STEP_FOR_ITEM[key] === step)) return step;
  }
  return "review";
}

// ---------------------------------------------------------------------------------------
// Form values <-> API
// ---------------------------------------------------------------------------------------

export interface PersonalValues {
  fullName: string;
  dateOfBirth: string;
  gender: "" | "male" | "female" | "other";
  bio: string;
}

export interface IdentityValues {
  aadhaarNumber: string;
  panNumber: string;
}

export interface EducationValues {
  entries: { degree: string; institution: string; year: string }[];
  experienceYears: string;
}

export interface AreaValues {
  latitude: number | null;
  longitude: number | null;
  radiusKm: string;
  addressText: string;
}

export interface BankValues {
  accountHolder: string;
  accountNumber: string;
  confirmAccountNumber: string;
  ifsc: string;
  bankName: string;
}

export const personalFromApp = (app: PanditApplication): PersonalValues => ({
  fullName: app.fullName ?? "",
  dateOfBirth: app.dateOfBirth ?? "",
  gender: app.gender ?? "",
  bio: app.bio ?? "",
});

export const educationFromApp = (app: PanditApplication): EducationValues => ({
  entries: app.education.map((e) => ({
    degree: e.degree,
    institution: e.institution,
    year: String(e.year),
  })),
  experienceYears: app.experienceYears === null ? "" : String(app.experienceYears),
});

export const areaFromApp = (app: PanditApplication): AreaValues => ({
  latitude: app.serviceLocation?.latitude ?? null,
  longitude: app.serviceLocation?.longitude ?? null,
  radiusKm: app.serviceRadiusKm === null ? "25" : String(app.serviceRadiusKm),
  addressText: app.serviceAddressText ?? "",
});

export const bankFromApp = (app: PanditApplication): BankValues => ({
  accountHolder: app.bank?.accountHolder ?? "",
  accountNumber: "",
  confirmAccountNumber: "",
  ifsc: app.bank?.ifsc ?? "",
  bankName: app.bank?.bankName ?? "",
});

// ---------------------------------------------------------------------------------------
// Validation. Each returns a map of field -> error key (messages `pandit.apply.errors.*`).
// ---------------------------------------------------------------------------------------

export type Errors<K extends string> = Partial<Record<K, string>>;

export function ageOn(dob: string, today: Date): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dob);
  if (!m) return null;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (
    date.getUTCFullYear() !== y ||
    date.getUTCMonth() !== mo - 1 ||
    date.getUTCDate() !== d
  ) {
    return null;
  }
  let age = today.getUTCFullYear() - y;
  if (
    today.getUTCMonth() < mo - 1 ||
    (today.getUTCMonth() === mo - 1 && today.getUTCDate() < d)
  ) {
    age -= 1;
  }
  return age;
}

export function validatePersonal(
  v: PersonalValues,
  today: Date = new Date(),
): Errors<keyof PersonalValues> {
  const e: Errors<keyof PersonalValues> = {};
  const name = v.fullName.trim();
  if (!name) e.fullName = "required";
  else if (name.length > LIMITS.fullName) e.fullName = "tooLong";
  if (!v.dateOfBirth) e.dateOfBirth = "required";
  else {
    const age = ageOn(v.dateOfBirth, today);
    if (age === null) e.dateOfBirth = "invalidDate";
    else if (age < 18 || age > 90) e.dateOfBirth = "ageRange";
  }
  if (v.bio.length > LIMITS.bio) e.bio = "tooLong";
  return e;
}

/** Numbers are optional here (the document upload is what the checklist requires). */
export function validateIdentity(
  v: IdentityValues,
  existing: { aadhaarProvided: boolean; panProvided: boolean },
): Errors<keyof IdentityValues> {
  const e: Errors<keyof IdentityValues> = {};
  const aadhaar = v.aadhaarNumber.replace(/[\s-]/g, "");
  if (aadhaar === "") {
    if (!existing.aadhaarProvided) e.aadhaarNumber = "required";
  } else if (!AADHAAR_PATTERN.test(aadhaar)) e.aadhaarNumber = "aadhaar";
  const pan = v.panNumber.trim().toUpperCase();
  if (pan === "") {
    if (!existing.panProvided) e.panNumber = "required";
  } else if (!PAN_PATTERN.test(pan)) e.panNumber = "pan";
  return e;
}

export function validateEducation(
  v: EducationValues,
  today: Date = new Date(),
): {
  fields: Errors<"experienceYears" | "entries">;
  entries: Errors<"degree" | "institution" | "year">[];
} {
  const fields: Errors<"experienceYears" | "entries"> = {};
  const entries: Errors<"degree" | "institution" | "year">[] = [];
  if (v.entries.length < 1) fields.entries = "atLeastOne";
  if (v.entries.length > LIMITS.education) fields.entries = "tooMany";
  const maxYear = today.getUTCFullYear();
  for (const entry of v.entries) {
    const e: Errors<"degree" | "institution" | "year"> = {};
    if (!entry.degree.trim()) e.degree = "required";
    else if (entry.degree.trim().length > LIMITS.degree) e.degree = "tooLong";
    if (!entry.institution.trim()) e.institution = "required";
    else if (entry.institution.trim().length > LIMITS.institution)
      e.institution = "tooLong";
    const year = Number(entry.year);
    if (!/^\d{4}$/.test(entry.year.trim())) e.year = "year";
    else if (year < 1950 || year > maxYear) e.year = "year";
    entries.push(e);
  }
  const years = v.experienceYears.trim();
  if (years === "") fields.experienceYears = "required";
  else if (!/^\d{1,2}$/.test(years) || Number(years) > 80)
    fields.experienceYears = "experience";
  return { fields, entries };
}

export const hasErrors = (e: object) => Object.keys(e).length > 0;

export function validateExpertise(selected: {
  specializations: string[];
  languages: string[];
}): Errors<"specializations" | "languages"> {
  const e: Errors<"specializations" | "languages"> = {};
  if (selected.specializations.length < 1) e.specializations = "atLeastOne";
  else if (selected.specializations.length > LIMITS.specializations)
    e.specializations = "tooMany";
  if (selected.languages.length < 1) e.languages = "atLeastOne";
  else if (selected.languages.length > LIMITS.languages) e.languages = "tooMany";
  return e;
}

export function validateArea(
  v: AreaValues,
): Errors<"location" | "radiusKm" | "addressText"> {
  const e: Errors<"location" | "radiusKm" | "addressText"> = {};
  if (v.latitude === null || v.longitude === null) e.location = "required";
  const radius = Number(v.radiusKm);
  if (!/^\d{1,3}$/.test(v.radiusKm.trim()) || radius < 1 || radius > 100)
    e.radiusKm = "radius";
  if (v.addressText.length > LIMITS.serviceAddressText) e.addressText = "tooLong";
  return e;
}

/**
 * Bank number is write-only. With a bank already saved it may be left blank to keep it, but
 * only while holder and IFSC are unchanged (the API replaces the whole account in one PUT).
 */
export function validateBank(
  v: BankValues,
  existing: { accountHolder: string; ifsc: string } | null,
): Errors<keyof BankValues> {
  const e: Errors<keyof BankValues> = {};
  const holder = v.accountHolder.trim();
  if (!holder) e.accountHolder = "required";
  else if (holder.length > LIMITS.accountHolder) e.accountHolder = "tooLong";
  const ifsc = v.ifsc.trim().toUpperCase();
  if (!IFSC_PATTERN.test(ifsc)) e.ifsc = "ifsc";
  const number = v.accountNumber.trim();
  const confirm = v.confirmAccountNumber.trim();
  if (number === "" && confirm === "" && existing) {
    if (
      !e.accountHolder &&
      !e.ifsc &&
      (holder !== existing.accountHolder || ifsc !== existing.ifsc)
    ) {
      e.accountNumber = "reenter";
    }
  } else if (!/^\d{9,18}$/.test(number)) e.accountNumber = "accountNumber";
  else if (number !== confirm) e.confirmAccountNumber = "mismatch";
  return e;
}

// ---------------------------------------------------------------------------------------
// Payload builders
// ---------------------------------------------------------------------------------------

export function personalPayload(v: PersonalValues): UpdateApplicationInput {
  return {
    fullName: v.fullName.trim(),
    dateOfBirth: v.dateOfBirth,
    ...(v.gender ? { gender: v.gender } : {}),
    bio: v.bio.trim() === "" ? null : v.bio.trim(),
  };
}

export function identityPayload(v: IdentityValues): UpdateApplicationInput {
  const aadhaar = v.aadhaarNumber.replace(/[\s-]/g, "");
  const pan = v.panNumber.trim().toUpperCase();
  return {
    ...(aadhaar ? { aadhaarNumber: aadhaar } : {}),
    ...(pan ? { panNumber: pan } : {}),
  };
}

export function educationPayload(v: EducationValues): UpdateApplicationInput {
  const education: EducationEntry[] = v.entries.map((e) => ({
    degree: e.degree.trim(),
    institution: e.institution.trim(),
    year: Number(e.year),
  }));
  return { education, experienceYears: Number(v.experienceYears) };
}

export function areaPayload(v: AreaValues): UpdateApplicationInput {
  return {
    serviceLocation: { latitude: v.latitude as number, longitude: v.longitude as number },
    serviceRadiusKm: Number(v.radiusKm),
    serviceAddressText: v.addressText.trim() === "" ? null : v.addressText.trim(),
  };
}

export function bankPayload(v: BankValues): BankInput {
  return {
    accountHolder: v.accountHolder.trim(),
    accountNumber: v.accountNumber.trim(),
    ifsc: v.ifsc.trim().toUpperCase(),
    ...(v.bankName.trim() ? { bankName: v.bankName.trim() } : {}),
  };
}

// ---------------------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------------------

export type FileProblem = "type" | "size" | "empty";

/** Client-side pre-check (the API re-checks size and magic bytes). */
export function checkFile(file: { type: string; size: number }): FileProblem | null {
  if (!(ACCEPTED_MIME_TYPES as readonly string[]).includes(file.type)) return "type";
  if (file.size === 0) return "empty";
  if (file.size > MAX_DOCUMENT_BYTES) return "size";
  return null;
}

export const isKnownSpecialization = (s: string) =>
  (SPECIALIZATIONS as readonly string[]).includes(s);
export const isKnownLanguage = (s: string) =>
  (LANGUAGES as readonly string[]).includes(s);

/** Statuses in which the applicant can still edit the application. */
export const isEditable = (status: PanditApplication["status"]) => status === "pending";

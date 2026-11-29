import {
  ONBOARDING_STEPS,
  type BusinessType,
  type LinkedAccountInput,
  type OnboardingStep,
} from "./types";

/** IFSC: four letters, a zero, six letters or digits (the format RBI issues). */
export const IFSC_PATTERN = /^[A-Z]{4}0[A-Z0-9]{6}$/;

export type BankProblem = "holder" | "ifsc" | "account" | "confirm";

export interface BankDraft {
  holderName: string;
  ifsc: string;
  accountNumber: string;
  confirmAccountNumber: string;
}

/** The API accepts 5 to 20 digits. */
export const isValidAccountNumber = (value: string): boolean => /^\d{5,20}$/.test(value);

/** What is wrong with a bank form; empty when it can be sent. The two account number entries must match. */
export function bankProblems(draft: BankDraft): BankProblem[] {
  const problems: BankProblem[] = [];
  if (draft.holderName.trim().length < 2) problems.push("holder");
  if (!IFSC_PATTERN.test(draft.ifsc.trim().toUpperCase())) problems.push("ifsc");
  if (!isValidAccountNumber(draft.accountNumber.trim())) problems.push("account");
  else if (draft.accountNumber.trim() !== draft.confirmAccountNumber.trim())
    problems.push("confirm");
  return problems;
}

/** The request body. The number is trimmed; the IFSC upper-cased. */
export function toBankInput(draft: BankDraft) {
  return {
    holderName: draft.holderName.trim(),
    ifsc: draft.ifsc.trim().toUpperCase(),
    accountNumber: draft.accountNumber.trim(),
  };
}

export const emptyBankDraft: BankDraft = {
  holderName: "",
  ifsc: "",
  accountNumber: "",
  confirmAccountNumber: "",
};

/** `details.missing` of a 409 TEMPLE_NOT_READY: the steps still open (known step keys, or free text). */
export function missingStepsFromDetails(details: unknown): string[] {
  if (!details || typeof details !== "object") return [];
  const d = details as { missing?: unknown; steps?: unknown };
  const list = Array.isArray(d.missing)
    ? d.missing
    : Array.isArray(d.steps)
      ? d.steps
      : [];
  return list.filter((x): x is string => typeof x === "string");
}

export const isOnboardingStep = (value: string): value is OnboardingStep =>
  (ONBOARDING_STEPS as readonly string[]).includes(value);

/** Other keys TEMPLE_NOT_READY can list (creating the linked account needs a legal name of 4+ characters). */
export const EXTRA_MISSING = ["legal_name_min_4_characters"] as const;
export type MissingKey = OnboardingStep | (typeof EXTRA_MISSING)[number];
export const isMissingKey = (value: string): value is MissingKey =>
  isOnboardingStep(value) || (EXTRA_MISSING as readonly string[]).includes(value);

const DIGITS = /^[0-9]{8,15}$/;
const PAN = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const GST = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface LinkedDraft {
  email: string;
  phone: string;
  contactName: string;
  businessType: string;
  category: string;
  subcategory: string;
  street1: string;
  street2: string;
  city: string;
  state: string;
  postalCode: string;
  pan: string;
  gst: string;
  stakeholderName: string;
  stakeholderEmail: string;
  stakeholderOwnership: string;
}

export const emptyLinkedDraft: LinkedDraft = {
  email: "",
  phone: "",
  contactName: "",
  businessType: "trust",
  category: "",
  subcategory: "",
  street1: "",
  street2: "",
  city: "",
  state: "",
  postalCode: "",
  pan: "",
  gst: "",
  stakeholderName: "",
  stakeholderEmail: "",
  stakeholderOwnership: "",
};

export type LinkedProblem =
  | "email"
  | "phone"
  | "contactName"
  | "category"
  | "subcategory"
  | "street1"
  | "city"
  | "state"
  | "postalCode"
  | "pan"
  | "gst"
  | "stakeholder"
  | "ownership";

/** Mirrors the API's rules for POST linked-account, so a bad form is explained before it is sent. */
export function linkedProblems(d: LinkedDraft): LinkedProblem[] {
  const out: LinkedProblem[] = [];
  const t = (v: string) => v.trim();
  if (!EMAIL.test(t(d.email)) || t(d.email).length > 132) out.push("email");
  if (!DIGITS.test(t(d.phone))) out.push("phone");
  if (t(d.contactName).length < 4) out.push("contactName");
  if (t(d.category) === "") out.push("category");
  if (t(d.subcategory) === "") out.push("subcategory");
  if (t(d.street1) === "") out.push("street1");
  if (t(d.city) === "") out.push("city");
  if (t(d.state).length < 2) out.push("state");
  if (!/^[0-9]{6}$/.test(t(d.postalCode))) out.push("postalCode");
  if (t(d.pan) !== "" && !PAN.test(t(d.pan).toUpperCase())) out.push("pan");
  if (t(d.gst) !== "" && !GST.test(t(d.gst).toUpperCase())) out.push("gst");
  const hasStakeholder = t(d.stakeholderName) !== "" || t(d.stakeholderEmail) !== "";
  if (
    hasStakeholder &&
    (t(d.stakeholderName).length < 2 || !EMAIL.test(t(d.stakeholderEmail)))
  )
    out.push("stakeholder");
  if (t(d.stakeholderOwnership) !== "") {
    const n = Number(t(d.stakeholderOwnership));
    if (!Number.isFinite(n) || n < 0 || n > 100) out.push("ownership");
  }
  return out;
}

/** The request body: blanks left out, PAN and GSTIN upper-cased. */
export function toLinkedInput(d: LinkedDraft): LinkedAccountInput {
  const t = (v: string) => v.trim();
  const hasStakeholder = t(d.stakeholderName) !== "" && t(d.stakeholderEmail) !== "";
  return {
    email: t(d.email),
    phone: t(d.phone),
    contactName: t(d.contactName),
    businessType: d.businessType as BusinessType,
    category: t(d.category),
    subcategory: t(d.subcategory),
    address: {
      street1: t(d.street1),
      ...(t(d.street2) ? { street2: t(d.street2) } : {}),
      city: t(d.city),
      state: t(d.state),
      postalCode: t(d.postalCode),
    },
    ...(t(d.pan) ? { pan: t(d.pan).toUpperCase() } : {}),
    ...(t(d.gst) ? { gst: t(d.gst).toUpperCase() } : {}),
    ...(hasStakeholder
      ? {
          stakeholder: {
            name: t(d.stakeholderName),
            email: t(d.stakeholderEmail),
            ...(t(d.stakeholderOwnership)
              ? { percentageOwnership: Number(t(d.stakeholderOwnership)) }
              : {}),
          },
        }
      : {}),
  };
}

/** "2026-12-01T06:30" typed in a datetime-local input (IST wall clock) to an ISO instant. */
export function istLocalToIso(value: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return null;
  const date = new Date(`${value}:00+05:30`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

/** An ISO instant to the value a datetime-local input expects, in IST. */
export function isoToIstLocal(iso: string): string {
  return new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().slice(0, 16);
}

/** Whole days from `from` to `to` (YYYY-MM-DD), inclusive; null when either is not a date or from is after to. */
export function rangeDaysInclusive(from: string, to: string): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return null;
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  if (Number.isNaN(a) || Number.isNaN(b) || a > b) return null;
  return Math.round((b - a) / 86_400_000) + 1;
}

/** The report window is capped at 92 days (decision 11). */
export const MAX_SETTLEMENT_DAYS = 92;

export type RangeProblem = "invalid" | "tooLong";
export function settlementRangeProblem(from: string, to: string): RangeProblem | null {
  const days = rangeDaysInclusive(from, to);
  if (days === null) return "invalid";
  return days > MAX_SETTLEMENT_DAYS ? "tooLong" : null;
}

/** "a, b ,c" -> ["a","b","c"]; lowercase slugs, no blanks or duplicates. */
export function parseSlugList(text: string): string[] {
  return [
    ...new Set(
      text
        .split(",")
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean),
    ),
  ];
}

/** kebab-case slug from a name, for a new temple. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

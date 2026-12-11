/**
 * Form validation ported faithfully from frontend/src/lib/validation/{address,family,profile}.ts.
 * Error keys map to the web catalogue: account.addresses.form.errors.<key>, account.family.form.errors.<key>,
 * account.profile.errors.<key>.
 */
import { isIndiaState } from "./india-states";
import {
  ADDRESS_LIMITS, DISPLAY_NAME_MAX, FAMILY_LIMITS, FAMILY_RELATIONS, PINCODE_PATTERN,
  type AddressFull, type AddressPayload, type FamilyMember, type FamilyMemberInput, type FamilyRelation,
} from "./types-account";

// ------------------------------------------------------------------------------------------ address

export interface AddressFormValues {
  label: string;
  line1: string;
  line2: string;
  landmark: string;
  city: string;
  state: string;
  pincode: string;
  latitude: string;
  longitude: string;
  isDefault: boolean;
}

export const emptyAddressForm = (isDefault = false): AddressFormValues => ({
  label: "", line1: "", line2: "", landmark: "", city: "", state: "", pincode: "", latitude: "", longitude: "", isDefault,
});

export function addressToForm(a: AddressFull): AddressFormValues {
  return {
    label: a.label, line1: a.line1, line2: a.line2 ?? "", landmark: a.landmark ?? "", city: a.city, state: a.state,
    pincode: a.pincode, latitude: a.latitude === null ? "" : String(a.latitude),
    longitude: a.longitude === null ? "" : String(a.longitude), isDefault: a.isDefault,
  };
}

export type AddressErrorKey =
  | "required" | "tooLong" | "pincode" | "latitude" | "longitude" | "coordinatesPair"
  | "pickState" | "pickCity" | "cityNotInList" | "stateMismatch";
export type AddressFormField = keyof AddressFormValues;
export type AddressFormErrors = Partial<Record<AddressFormField, AddressErrorKey>>;

/** Parses a decimal coordinate; null when blank or not a finite number. */
export function parseCoordinate(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === "" || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

/** Rounds a coordinate to 6 decimals (about 11 cm) for display and storage. */
export const roundCoordinate = (n: number): string => String(Math.round(n * 1e6) / 1e6);

export interface AddressFormContext {
  /** State of the looked-up PIN code, when known. */
  pincodeState?: string | null;
  /** Places offered for the PIN code (the only valid cities). Undefined while unknown. */
  cityOptions?: readonly string[];
}

export function validateAddressForm(values: AddressFormValues, context: AddressFormContext = {}): AddressFormErrors {
  const errors: AddressFormErrors = {};
  if (values.state.trim() === "" || !isIndiaState(values.state)) errors.state = "pickState";
  else if (context.pincodeState && context.pincodeState !== values.state) errors.state = "stateMismatch";
  if (values.city.trim() === "") errors.city = "pickCity";
  else if (context.cityOptions && !context.cityOptions.includes(values.city)) errors.city = "cityNotInList";

  for (const field of ["label", "line1"] as const) {
    const v = values[field].trim();
    if (v === "") errors[field] = "required";
    else if (v.length > ADDRESS_LIMITS[field]) errors[field] = "tooLong";
  }
  for (const field of ["line2", "landmark"] as const) {
    if (values[field].trim().length > ADDRESS_LIMITS[field]) errors[field] = "tooLong";
  }
  if (values.pincode.trim() === "") errors.pincode = "required";
  else if (!PINCODE_PATTERN.test(values.pincode.trim())) errors.pincode = "pincode";

  const latBlank = values.latitude.trim() === "";
  const lngBlank = values.longitude.trim() === "";
  if (latBlank !== lngBlank) errors[latBlank ? "latitude" : "longitude"] = "coordinatesPair";
  if (!latBlank) {
    const lat = parseCoordinate(values.latitude);
    if (lat === null || lat < -90 || lat > 90) errors.latitude = "latitude";
  }
  if (!lngBlank) {
    const lng = parseCoordinate(values.longitude);
    if (lng === null || lng < -180 || lng > 180) errors.longitude = "longitude";
  }
  return errors;
}

/** Converts valid form values into the API payload. Call only after validation passes. */
export function toAddressInput(values: AddressFormValues): AddressPayload {
  const optional = (v: string) => (v.trim() === "" ? null : v.trim());
  return {
    label: values.label.trim(), line1: values.line1.trim(), line2: optional(values.line2), landmark: optional(values.landmark),
    city: values.city.trim(), state: values.state.trim(), pincode: values.pincode.trim(),
    latitude: parseCoordinate(values.latitude), longitude: parseCoordinate(values.longitude), isDefault: values.isDefault,
  };
}

export type LabelKind = "home" | "office" | "other";
export const CANONICAL_LABEL: Record<Exclude<LabelKind, "other">, string> = { home: "Home", office: "Office" };

/** Which radio an existing label corresponds to. A blank label (new address) starts as Home. */
export function labelKindOf(label: string): LabelKind {
  const l = label.trim().toLowerCase();
  if (l === "" || l === "home") return "home";
  if (l === "office") return "office";
  return "other";
}

/** Whether a geocode lookup is worth making (web: line1 >= 3 chars, city, state and a full PIN). */
export function canGeocode(v: Pick<AddressFormValues, "line1" | "city" | "state" | "pincode">): boolean {
  return v.line1.trim().length >= 3 && v.city.trim() !== "" && v.state.trim() !== "" && PINCODE_PATTERN.test(v.pincode.trim());
}

// ------------------------------------------------------------------------------------------ family

export interface FamilyFormValues {
  name: string;
  relation: FamilyRelation | "";
  gotra: string;
  dateOfBirth: string;
  nakshatra: string;
}
export const emptyFamilyForm = (): FamilyFormValues => ({ name: "", relation: "", gotra: "", dateOfBirth: "", nakshatra: "" });
export const familyToForm = (m: FamilyMember): FamilyFormValues => ({
  name: m.name, relation: m.relation, gotra: m.gotra ?? "", dateOfBirth: m.dateOfBirth ?? "", nakshatra: m.nakshatra ?? "",
});

export type FamilyErrorKey = "required" | "tooLong" | "dateInvalid" | "dateFuture";
export type FamilyFormErrors = Partial<Record<keyof FamilyFormValues, FamilyErrorKey>>;

/** True for a real calendar date written YYYY-MM-DD. */
export function isValidIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

export function todayIso(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function validateFamilyForm(values: FamilyFormValues, today: string = todayIso()): FamilyFormErrors {
  const errors: FamilyFormErrors = {};
  const name = values.name.trim();
  if (name === "") errors.name = "required";
  else if (name.length > FAMILY_LIMITS.name) errors.name = "tooLong";
  if (!(FAMILY_RELATIONS as readonly string[]).includes(values.relation)) errors.relation = "required";
  if (values.gotra.trim().length > FAMILY_LIMITS.gotra) errors.gotra = "tooLong";
  if (values.nakshatra.trim().length > FAMILY_LIMITS.nakshatra) errors.nakshatra = "tooLong";
  if (values.dateOfBirth !== "") {
    if (!isValidIsoDate(values.dateOfBirth)) errors.dateOfBirth = "dateInvalid";
    else if (values.dateOfBirth > today) errors.dateOfBirth = "dateFuture";
  }
  return errors;
}

export function toFamilyMemberInput(values: FamilyFormValues): FamilyMemberInput {
  const optional = (v: string) => (v.trim() === "" ? null : v.trim());
  return {
    name: values.name.trim(), relation: values.relation as FamilyRelation, gotra: optional(values.gotra),
    dateOfBirth: values.dateOfBirth === "" ? null : values.dateOfBirth, nakshatra: optional(values.nakshatra),
  };
}

// ------------------------------------------------------------------------------------------ profile

export type ProfileErrorKey = "required" | "tooLong";
export function validateDisplayName(value: string): ProfileErrorKey | null {
  const name = value.trim();
  if (name === "") return "required";
  if (name.length > DISPLAY_NAME_MAX) return "tooLong";
  return null;
}

// ------------------------------------------------------------------------------------------ referral

/** Referral codes are 8 characters from `A-HJ-NP-Z2-9` (backend `REFERRAL_CODE_RE`). */
export const REFERRAL_CODE_FORMAT = /^[A-HJ-NP-Z2-9]{8}$/;
export const normalizeReferralCode = (v: string): string => v.trim().toUpperCase();
export const isValidReferralCode = (v: string): boolean => REFERRAL_CODE_FORMAT.test(normalizeReferralCode(v));

// ------------------------------------------------------------------------------------------ server errors

/**
 * Best-effort extraction of per-field messages from `VALIDATION_ERROR.details` (ported from web identity.ts). Accepts
 * `{ field: "msg" | ["msg"] }`, `[{ field|path, message }]` and `{ fieldErrors: {...} }`; returns {} otherwise.
 */
export function fieldErrorsFromDetails(details: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (field: unknown, message: unknown) => {
    const key = Array.isArray(field) ? field.join(".") : field;
    const msg = Array.isArray(message) ? message[0] : message;
    if (typeof key === "string" && key && typeof msg === "string" && msg && !(key in out)) out[key] = msg;
  };
  const visit = (value: unknown): void => {
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === "object") {
          const i = item as Record<string, unknown>;
          add(i.field ?? i.path ?? i.property, i.message ?? i.messages);
        }
      }
    } else if (value && typeof value === "object") {
      const v = value as Record<string, unknown>;
      if ("fieldErrors" in v) return visit(v.fieldErrors);
      for (const [k, val] of Object.entries(v)) add(k, val);
    }
  };
  visit(details);
  return out;
}

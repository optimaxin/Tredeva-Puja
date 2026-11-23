import {
  ADDRESS_LIMITS,
  PINCODE_PATTERN,
  type Address,
  type AddressInput,
} from "@/lib/api/identity";
import { isIndiaState } from "@/lib/india-states";

/** Form state: everything is a string so inputs stay controlled. */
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
  label: "",
  line1: "",
  line2: "",
  landmark: "",
  city: "",
  state: "",
  pincode: "",
  latitude: "",
  longitude: "",
  isDefault,
});

export function addressToForm(address: Address): AddressFormValues {
  return {
    label: address.label,
    line1: address.line1,
    line2: address.line2 ?? "",
    landmark: address.landmark ?? "",
    city: address.city,
    state: address.state,
    pincode: address.pincode,
    latitude: address.latitude === null ? "" : String(address.latitude),
    longitude: address.longitude === null ? "" : String(address.longitude),
    isDefault: address.isDefault,
  };
}

/** Error keys map to messages `account.addresses.form.errors.<key>`. */
export type AddressErrorKey =
  | "required"
  | "tooLong"
  | "pincode"
  | "latitude"
  | "longitude"
  | "coordinatesPair"
  | "pickState"
  | "pickCity"
  | "cityNotInList"
  | "stateMismatch";

export type AddressFormField = keyof AddressFormValues;
export type AddressFormErrors = Partial<Record<AddressFormField, AddressErrorKey>>;

/** Parses a decimal coordinate; null when blank or not a finite number. */
export function parseCoordinate(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === "" || !/^[+-]?(\d+\.?\d*|\.\d+)$/.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

const REQUIRED: AddressFormField[] = ["label", "line1"];
const OPTIONAL_LIMITED: AddressFormField[] = ["line2", "landmark"];

/** What the PIN code lookup told us; used to check the dropdown choices against it. */
export interface AddressFormContext {
  /** State of the looked-up PIN code, when known. */
  pincodeState?: string | null;
  /** Places offered for the PIN code (the only valid cities). Undefined while unknown. */
  cityOptions?: readonly string[];
}

export function validateAddressForm(
  values: AddressFormValues,
  context: AddressFormContext = {},
): AddressFormErrors {
  const errors: AddressFormErrors = {};

  // State and city are dropdowns: only a listed value is acceptable.
  if (values.state.trim() === "" || !isIndiaState(values.state))
    errors.state = "pickState";
  else if (context.pincodeState && context.pincodeState !== values.state) {
    errors.state = "stateMismatch";
  }
  if (values.city.trim() === "") errors.city = "pickCity";
  else if (context.cityOptions && !context.cityOptions.includes(values.city)) {
    errors.city = "cityNotInList";
  }

  for (const field of REQUIRED) {
    const value = values[field] as string;
    if (value.trim() === "") errors[field] = "required";
    else if (value.trim().length > ADDRESS_LIMITS[field as keyof typeof ADDRESS_LIMITS]) {
      errors[field] = "tooLong";
    }
  }
  for (const field of OPTIONAL_LIMITED) {
    const value = values[field] as string;
    if (value.trim().length > ADDRESS_LIMITS[field as keyof typeof ADDRESS_LIMITS]) {
      errors[field] = "tooLong";
    }
  }

  if (values.pincode.trim() === "") errors.pincode = "required";
  else if (!PINCODE_PATTERN.test(values.pincode.trim())) errors.pincode = "pincode";

  const latBlank = values.latitude.trim() === "";
  const lngBlank = values.longitude.trim() === "";
  if (latBlank !== lngBlank) {
    // Both or neither: flag the one that is missing.
    errors[latBlank ? "latitude" : "longitude"] = "coordinatesPair";
  }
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
export function toAddressInput(values: AddressFormValues): AddressInput {
  const optional = (v: string) => (v.trim() === "" ? null : v.trim());
  return {
    label: values.label.trim(),
    line1: values.line1.trim(),
    line2: optional(values.line2),
    landmark: optional(values.landmark),
    city: values.city.trim(),
    state: values.state.trim(),
    pincode: values.pincode.trim(),
    latitude: parseCoordinate(values.latitude),
    longitude: parseCoordinate(values.longitude),
    isDefault: values.isDefault,
  };
}

/** Rounds a map coordinate to 6 decimals (about 11 cm) for display and storage. */
export function roundCoordinate(n: number): string {
  return String(Math.round(n * 1e6) / 1e6);
}

import {
  FAMILY_LIMITS,
  FAMILY_RELATIONS,
  type FamilyMember,
  type FamilyMemberInput,
  type FamilyRelation,
} from "@/lib/api/identity";

export interface FamilyFormValues {
  name: string;
  relation: FamilyRelation | "";
  gotra: string;
  dateOfBirth: string;
  nakshatra: string;
}

export const emptyFamilyForm = (): FamilyFormValues => ({
  name: "",
  relation: "",
  gotra: "",
  dateOfBirth: "",
  nakshatra: "",
});

export function familyToForm(member: FamilyMember): FamilyFormValues {
  return {
    name: member.name,
    relation: member.relation,
    gotra: member.gotra ?? "",
    dateOfBirth: member.dateOfBirth ?? "",
    nakshatra: member.nakshatra ?? "",
  };
}

/** Error keys map to messages `account.family.form.errors.<key>`. */
export type FamilyErrorKey = "required" | "tooLong" | "dateInvalid" | "dateFuture";
export type FamilyFormErrors = Partial<Record<keyof FamilyFormValues, FamilyErrorKey>>;

/** True for a real calendar date written YYYY-MM-DD. */
export function isValidIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(y, m - 1, d));
  return (
    date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
  );
}

export function todayIso(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function validateFamilyForm(
  values: FamilyFormValues,
  today: string = todayIso(),
): FamilyFormErrors {
  const errors: FamilyFormErrors = {};
  const name = values.name.trim();
  if (name === "") errors.name = "required";
  else if (name.length > FAMILY_LIMITS.name) errors.name = "tooLong";

  if (!(FAMILY_RELATIONS as readonly string[]).includes(values.relation)) {
    errors.relation = "required";
  }
  if (values.gotra.trim().length > FAMILY_LIMITS.gotra) errors.gotra = "tooLong";
  if (values.nakshatra.trim().length > FAMILY_LIMITS.nakshatra)
    errors.nakshatra = "tooLong";

  if (values.dateOfBirth !== "") {
    if (!isValidIsoDate(values.dateOfBirth)) errors.dateOfBirth = "dateInvalid";
    else if (values.dateOfBirth > today) errors.dateOfBirth = "dateFuture";
  }
  return errors;
}

/** Converts valid form values into the API payload. Call only after validation passes. */
export function toFamilyMemberInput(values: FamilyFormValues): FamilyMemberInput {
  const optional = (v: string) => (v.trim() === "" ? null : v.trim());
  return {
    name: values.name.trim(),
    relation: values.relation as FamilyRelation,
    gotra: optional(values.gotra),
    dateOfBirth: values.dateOfBirth === "" ? null : values.dateOfBirth,
    nakshatra: optional(values.nakshatra),
  };
}

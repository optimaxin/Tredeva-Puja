import type { PolicyInput, PolicyKind } from "@/lib/api/admin-policies";

export interface PolicyForm {
  kind: PolicyKind;
  titleEn: string;
  titleHi: string;
  bodyEn: string;
  bodyHi: string;
  required: boolean;
}

export const TITLE_MAX = 200;
export const BODY_MAX = 50_000;

export const emptyPolicyForm = (kind: PolicyKind = "pandit_agreement"): PolicyForm => ({
  kind,
  titleEn: "",
  titleHi: "",
  bodyEn: "",
  bodyHi: "",
  required: true,
});

export type PolicyFormErrors = Partial<
  Record<"titleEn" | "titleHi" | "bodyEn" | "bodyHi", "required" | "tooLong">
>;

export function validatePolicyForm(form: PolicyForm): PolicyFormErrors {
  const errors: PolicyFormErrors = {};
  if (form.titleEn.trim() === "") errors.titleEn = "required";
  else if (form.titleEn.trim().length > TITLE_MAX) errors.titleEn = "tooLong";
  if (form.titleHi.trim().length > TITLE_MAX) errors.titleHi = "tooLong";
  if (form.bodyEn.trim() === "") errors.bodyEn = "required";
  else if (form.bodyEn.length > BODY_MAX) errors.bodyEn = "tooLong";
  if (form.bodyHi.length > BODY_MAX) errors.bodyHi = "tooLong";
  return errors;
}

export function formToPolicyInput(form: PolicyForm): PolicyInput {
  const titleHi = form.titleHi.trim();
  const bodyHi = form.bodyHi.trim();
  return {
    kind: form.kind,
    titleEn: form.titleEn.trim(),
    ...(titleHi ? { titleHi } : {}),
    bodyEn: form.bodyEn.trim(),
    ...(bodyHi ? { bodyHi } : {}),
    required: form.required,
  };
}

/** The version a new policy of `kind` will get (the API computes it; this is for the button label). */
export function nextVersion(
  policies: readonly { kind: PolicyKind; version: number }[],
  kind: PolicyKind,
): number {
  return (
    policies.reduce((max, p) => (p.kind === kind ? Math.max(max, p.version) : max), 0) + 1
  );
}

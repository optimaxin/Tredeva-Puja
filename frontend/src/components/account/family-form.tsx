"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import {
  FAMILY_RELATIONS,
  fieldErrorsFromDetails,
  isIdentityApiError,
  type FamilyMemberInput,
} from "@/lib/api/identity";
import {
  toFamilyMemberInput,
  todayIso,
  validateFamilyForm,
  type FamilyFormErrors,
  type FamilyFormValues,
} from "@/lib/validation/family";
import { ErrorNotice, useIdentityErrorMessage } from "./feedback";

export interface FamilyFormProps {
  mode: "add" | "edit";
  initial: FamilyFormValues;
  onSubmit: (input: FamilyMemberInput) => Promise<void>;
  onCancel: () => void;
}

const FIELDS = ["name", "relation", "gotra", "dateOfBirth", "nakshatra"] as const;

export function FamilyForm({ mode, initial, onSubmit, onCancel }: FamilyFormProps) {
  const t = useTranslations("account");
  const describe = useIdentityErrorMessage();
  const [values, setValues] = useState<FamilyFormValues>(initial);
  const [errors, setErrors] = useState<FamilyFormErrors>({});
  const [serverErrors, setServerErrors] = useState<Partial<Record<string, string>>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const formRef = useRef<HTMLFormElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  const set = <K extends keyof FamilyFormValues>(
    field: K,
    value: FamilyFormValues[K],
  ) => {
    setValues((prev) => ({ ...prev, [field]: value }));
    setErrors((prev) => ({ ...prev, [field]: undefined }));
    setServerErrors((prev) => ({ ...prev, [field]: undefined }));
  };

  const errorFor = (field: keyof FamilyFormValues): string | undefined => {
    const key = errors[field];
    return key ? t(`family.form.errors.${key}`) : serverErrors[field];
  };

  const focusFirstInvalid = () =>
    requestAnimationFrame(() =>
      formRef.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus(),
    );

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setFailure(null);
    const found = validateFamilyForm(values);
    setErrors(found);
    if (Object.keys(found).length > 0) {
      setFailure(t("common.fixErrors"));
      focusFirstInvalid();
      return;
    }
    setSubmitting(true);
    try {
      await onSubmit(toFamilyMemberInput(values));
    } catch (error) {
      setFailure(describe(error));
      if (isIdentityApiError(error) && error.code === "VALIDATION_ERROR") {
        const fields = fieldErrorsFromDetails(error.details);
        const mine = Object.fromEntries(
          Object.entries(fields).filter(([key]) =>
            (FIELDS as readonly string[]).includes(key),
          ),
        );
        setServerErrors(mine);
        if (Object.keys(mine).length > 0) focusFirstInvalid();
      }
    } finally {
      setSubmitting(false);
    }
  }

  const idPrefix = mode === "add" ? "family-add" : "family-edit";

  return (
    <Card
      as="section"
      aria-labelledby={`${idPrefix}-title`}
      className="flex flex-col gap-6"
    >
      <h2
        id={`${idPrefix}-title`}
        ref={headingRef}
        tabIndex={-1}
        className="type-h3 text-ctx-heading outline-none"
      >
        {t(mode === "add" ? "family.form.addTitle" : "family.form.editTitle")}
      </h2>

      <form
        ref={formRef}
        onSubmit={handleSubmit}
        noValidate
        className="flex flex-col gap-6"
      >
        <p className="type-body-sm text-ctx-muted">{t("common.required")}</p>

        <Field label={t("family.form.name")} error={errorFor("name")} required>
          {(p) => (
            <Input
              {...p}
              name="name"
              autoComplete="off"
              value={values.name}
              onChange={(e) => set("name", e.target.value)}
            />
          )}
        </Field>

        <Field label={t("family.form.relation")} error={errorFor("relation")} required>
          {(p) => (
            <Select
              {...p}
              name="relation"
              value={values.relation}
              onChange={(e) =>
                set("relation", e.target.value as FamilyFormValues["relation"])
              }
            >
              <option value="" disabled>
                {t("common.choose")}
              </option>
              {FAMILY_RELATIONS.map((relation) => (
                <option key={relation} value={relation}>
                  {t(`family.relations.${relation}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>

        <Field
          label={t("family.form.gotra")}
          hint={t("family.form.gotraHint")}
          error={errorFor("gotra")}
        >
          {(p) => (
            <Input
              {...p}
              name="gotra"
              value={values.gotra}
              onChange={(e) => set("gotra", e.target.value)}
            />
          )}
        </Field>

        <div className="grid gap-6 sm:grid-cols-2">
          <Field label={t("family.form.dateOfBirth")} error={errorFor("dateOfBirth")}>
            {(p) => (
              <Input
                {...p}
                type="date"
                name="dateOfBirth"
                max={todayIso()}
                value={values.dateOfBirth}
                onChange={(e) => set("dateOfBirth", e.target.value)}
              />
            )}
          </Field>
          <Field label={t("family.form.nakshatra")} error={errorFor("nakshatra")}>
            {(p) => (
              <Input
                {...p}
                name="nakshatra"
                value={values.nakshatra}
                onChange={(e) => set("nakshatra", e.target.value)}
              />
            )}
          </Field>
        </div>

        {failure ? <ErrorNotice>{failure}</ErrorNotice> : null}

        <div className="flex flex-wrap gap-3">
          <Button
            type="submit"
            variant="primary-light"
            loading={submitting}
            loadingLabel={t("common.saving")}
          >
            {t(mode === "add" ? "family.form.submitAdd" : "family.form.submitEdit")}
          </Button>
          <Button type="button" variant="secondary-light" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
        </div>
      </form>
    </Card>
  );
}

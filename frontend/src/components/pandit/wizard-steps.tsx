"use client";

import { PlusIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, type FormEvent, type ReactNode } from "react";
import { ErrorNotice } from "@/components/account/feedback";
import { LazyAddressMap } from "@/components/account/address-map-lazy";
import { Button } from "@/components/ui/button";
import { Pill } from "@/components/ui/badge";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import {
  panditApi,
  type DocumentSummary,
  type PanditApplication,
} from "@/lib/api/pandit";
import {
  areaFromApp,
  areaPayload,
  bankFromApp,
  bankPayload,
  educationFromApp,
  educationPayload,
  hasErrors,
  identityPayload,
  personalFromApp,
  personalPayload,
  validateArea,
  validateBank,
  validateEducation,
  validateExpertise,
  validateIdentity,
  validatePersonal,
  type AreaValues,
  type BankValues,
  type EducationValues,
  type IdentityValues,
  type PersonalValues,
} from "@/lib/pandit/application";
import { LANGUAGES, LIMITS, SPECIALIZATIONS } from "@/lib/pandit-constants";
import { DocumentUploader } from "./document-uploader";
import { useApiAction } from "./use-api-action";

export interface StepProps {
  app: PanditApplication;
  /** Called with the fresh application after a successful save; the wizard then advances. */
  onSaved: (app: PanditApplication) => void;
  onBack?: () => void;
  onDocuments: {
    uploaded: (doc: DocumentSummary) => void;
    deleted: (id: string) => void;
  };
  /** Overrides the "Next" label of the submit button (the standalone bank page uses "Save"). */
  nextLabel?: string;
}

function StepForm({
  title,
  children,
  onSubmit,
  onBack,
  busy,
  error,
  nextLabel,
}: {
  title: string;
  children: ReactNode;
  onSubmit: () => void;
  onBack?: () => void;
  busy: boolean;
  error: string | null;
  nextLabel?: string;
}) {
  const t = useTranslations("pandit.apply");
  return (
    <form
      noValidate
      onSubmit={(e: FormEvent) => {
        e.preventDefault();
        onSubmit();
      }}
      className="flex flex-col gap-6"
    >
      <h2 className="type-h3 text-ctx-heading">{title}</h2>
      {children}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <div className="flex flex-wrap gap-3">
        {onBack ? (
          <Button
            type="button"
            variant="secondary-light"
            onClick={onBack}
            disabled={busy}
          >
            {t("back")}
          </Button>
        ) : null}
        <Button type="submit" disabled={busy}>
          {busy ? t("saving") : (nextLabel ?? t("next"))}
        </Button>
      </div>
    </form>
  );
}

type ErrKey =
  | "required"
  | "tooLong"
  | "invalidDate"
  | "ageRange"
  | "aadhaar"
  | "pan"
  | "atLeastOne"
  | "tooMany"
  | "year"
  | "experience"
  | "radius"
  | "pinRequired"
  | "ifsc"
  | "accountNumber"
  | "mismatch"
  | "reenter";

/** Validation keys (from lib/pandit/application) -> translated messages. */
function useErr() {
  const e = useTranslations("pandit.apply.errors");
  return (key?: string) => (key ? e(key as ErrKey) : undefined);
}

// ---------------------------------------------------------------------------------------
// 1. Personal details + photo
// ---------------------------------------------------------------------------------------
export function PersonalStep({ app, onSaved, onBack, onDocuments }: StepProps) {
  const t = useTranslations("pandit.apply");
  const err = useErr();
  const [v, setV] = useState<PersonalValues>(() => personalFromApp(app));
  const [errors, setErrors] = useState<ReturnType<typeof validatePersonal>>({});
  const { busy, error, run } = useApiAction();
  const set = <K extends keyof PersonalValues>(k: K, value: PersonalValues[K]) =>
    setV((s) => ({ ...s, [k]: value }));

  return (
    <StepForm
      title={t("steps.personal")}
      busy={busy}
      error={error}
      onBack={onBack}
      onSubmit={async () => {
        const e = validatePersonal(v);
        setErrors(e);
        if (hasErrors(e)) return;
        const result = await run(() => panditApi.updateApplication(personalPayload(v)));
        if (result.ok) onSaved(result.value);
      }}
    >
      <Field label={t("personal.fullName")} required error={err(errors.fullName)}>
        {(p) => (
          <Input
            {...p}
            autoComplete="name"
            maxLength={LIMITS.fullName + 20}
            value={v.fullName}
            onChange={(e) => set("fullName", e.target.value)}
          />
        )}
      </Field>
      <div className="grid gap-6 sm:grid-cols-2">
        <Field
          label={t("personal.dateOfBirth")}
          required
          error={err(errors.dateOfBirth)}
          hint={t("personal.dateOfBirthHint")}
        >
          {(p) => (
            <Input
              {...p}
              type="date"
              autoComplete="bday"
              value={v.dateOfBirth}
              onChange={(e) => set("dateOfBirth", e.target.value)}
            />
          )}
        </Field>
        <Field label={t("personal.gender")}>
          {(p) => (
            <Select
              {...p}
              value={v.gender}
              onChange={(e) => set("gender", e.target.value as PersonalValues["gender"])}
            >
              <option value="">{t("personal.genderNone")}</option>
              <option value="male">{t("personal.male")}</option>
              <option value="female">{t("personal.female")}</option>
              <option value="other">{t("personal.other")}</option>
            </Select>
          )}
        </Field>
      </div>
      <Field
        label={t("personal.bio")}
        hint={t("personal.bioHint")}
        error={err(errors.bio)}
      >
        {(p) => (
          <Textarea
            {...p}
            maxLength={LIMITS.bio + 50}
            value={v.bio}
            onChange={(e) => set("bio", e.target.value)}
          />
        )}
      </Field>
      <DocumentUploader
        kind="photo"
        documents={app.documents}
        onUploaded={onDocuments.uploaded}
        onDeleted={onDocuments.deleted}
      />
    </StepForm>
  );
}

// ---------------------------------------------------------------------------------------
// 2. Aadhaar and PAN
// ---------------------------------------------------------------------------------------
export function IdentityStep({ app, onSaved, onBack, onDocuments }: StepProps) {
  const t = useTranslations("pandit.apply");
  const err = useErr();
  const [v, setV] = useState<IdentityValues>({ aadhaarNumber: "", panNumber: "" });
  const [errors, setErrors] = useState<ReturnType<typeof validateIdentity>>({});
  const { busy, error, run } = useApiAction();

  return (
    <StepForm
      title={t("steps.identity")}
      busy={busy}
      error={error}
      onBack={onBack}
      onSubmit={async () => {
        const e = validateIdentity(v, {
          aadhaarProvided: app.aadhaarProvided,
          panProvided: app.panLast4 !== null,
        });
        setErrors(e);
        if (hasErrors(e)) return;
        const payload = identityPayload(v);
        // Nothing new typed (numbers already stored): just move on.
        if (Object.keys(payload).length === 0) return onSaved(app);
        const result = await run(() => panditApi.updateApplication(payload));
        if (result.ok) {
          setV({ aadhaarNumber: "", panNumber: "" });
          onSaved(result.value);
        }
      }}
    >
      <p className="type-body-sm text-ctx-muted">{t("identity.privacy")}</p>
      <Field
        label={t("identity.aadhaarNumber")}
        required={!app.aadhaarProvided}
        error={err(errors.aadhaarNumber)}
        hint={
          app.aadhaarProvided ? t("identity.aadhaarSaved") : t("identity.aadhaarHint")
        }
      >
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            autoComplete="off"
            maxLength={14}
            value={v.aadhaarNumber}
            onChange={(e) => setV((s) => ({ ...s, aadhaarNumber: e.target.value }))}
          />
        )}
      </Field>
      <DocumentUploader
        kind="aadhaar"
        documents={app.documents}
        onUploaded={onDocuments.uploaded}
        onDeleted={onDocuments.deleted}
      />
      <Field
        label={t("identity.panNumber")}
        required={app.panLast4 === null}
        error={err(errors.panNumber)}
        hint={
          app.panLast4
            ? t("identity.panSaved", { last4: app.panLast4 })
            : t("identity.panHint")
        }
      >
        {(p) => (
          <Input
            {...p}
            autoComplete="off"
            autoCapitalize="characters"
            maxLength={10}
            value={v.panNumber}
            onChange={(e) =>
              setV((s) => ({ ...s, panNumber: e.target.value.toUpperCase() }))
            }
          />
        )}
      </Field>
      <DocumentUploader
        kind="pan"
        documents={app.documents}
        onUploaded={onDocuments.uploaded}
        onDeleted={onDocuments.deleted}
      />
    </StepForm>
  );
}

// ---------------------------------------------------------------------------------------
// 3. Education and experience
// ---------------------------------------------------------------------------------------
export function ExperienceStep({ app, onSaved, onBack, onDocuments }: StepProps) {
  const t = useTranslations("pandit.apply");
  const err = useErr();
  const [v, setV] = useState<EducationValues>(() => {
    const initial = educationFromApp(app);
    return initial.entries.length
      ? initial
      : { ...initial, entries: [{ degree: "", institution: "", year: "" }] };
  });
  const [errors, setErrors] = useState<ReturnType<typeof validateEducation>>({
    fields: {},
    entries: [],
  });
  const { busy, error, run } = useApiAction();

  const setEntry = (i: number, key: "degree" | "institution" | "year", value: string) =>
    setV((s) => ({
      ...s,
      entries: s.entries.map((e, idx) => (idx === i ? { ...e, [key]: value } : e)),
    }));

  return (
    <StepForm
      title={t("steps.experience")}
      busy={busy}
      error={error}
      onBack={onBack}
      onSubmit={async () => {
        const e = validateEducation(v);
        setErrors(e);
        if (hasErrors(e.fields) || e.entries.some(hasErrors)) return;
        const result = await run(() => panditApi.updateApplication(educationPayload(v)));
        if (result.ok) onSaved(result.value);
      }}
    >
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 type-label text-ctx-heading">
          {t("experience.educationTitle")}
        </legend>
        {errors.fields.entries ? (
          <p role="alert" className="type-body-sm text-ctx-error">
            {err(errors.fields.entries)}
          </p>
        ) : null}
        {v.entries.map((entry, i) => (
          <div
            key={i}
            className="grid gap-4 rounded-lg border border-ctx-line p-4 sm:grid-cols-6"
          >
            <Field
              className="sm:col-span-3"
              label={t("experience.degree")}
              required
              error={err(errors.entries[i]?.degree)}
            >
              {(p) => (
                <Input
                  {...p}
                  value={entry.degree}
                  onChange={(e) => setEntry(i, "degree", e.target.value)}
                />
              )}
            </Field>
            <Field
              className="sm:col-span-2"
              label={t("experience.institution")}
              required
              error={err(errors.entries[i]?.institution)}
            >
              {(p) => (
                <Input
                  {...p}
                  value={entry.institution}
                  onChange={(e) => setEntry(i, "institution", e.target.value)}
                />
              )}
            </Field>
            <Field
              label={t("experience.year")}
              required
              error={err(errors.entries[i]?.year)}
            >
              {(p) => (
                <Input
                  {...p}
                  inputMode="numeric"
                  maxLength={4}
                  value={entry.year}
                  onChange={(e) => setEntry(i, "year", e.target.value)}
                />
              )}
            </Field>
            {v.entries.length > 1 ? (
              <div className="sm:col-span-6">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() =>
                    setV((s) => ({ ...s, entries: s.entries.filter((_, j) => j !== i) }))
                  }
                >
                  <Trash2Icon aria-hidden="true" className="size-4" />
                  {t("experience.removeEntry")}
                </Button>
              </div>
            ) : null}
          </div>
        ))}
        {v.entries.length < LIMITS.education ? (
          <div>
            <Button
              type="button"
              variant="secondary-light"
              size="sm"
              onClick={() =>
                setV((s) => ({
                  ...s,
                  entries: [...s.entries, { degree: "", institution: "", year: "" }],
                }))
              }
            >
              <PlusIcon aria-hidden="true" className="size-4" />
              {t("experience.addEntry")}
            </Button>
          </div>
        ) : null}
      </fieldset>
      <Field
        label={t("experience.years")}
        required
        error={err(errors.fields.experienceYears)}
        hint={t("experience.yearsHint")}
      >
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            maxLength={2}
            className="sm:max-w-40"
            value={v.experienceYears}
            onChange={(e) => setV((s) => ({ ...s, experienceYears: e.target.value }))}
          />
        )}
      </Field>
      <DocumentUploader
        kind="education"
        documents={app.documents}
        onUploaded={onDocuments.uploaded}
        onDeleted={onDocuments.deleted}
      />
      <DocumentUploader
        kind="experience"
        documents={app.documents}
        onUploaded={onDocuments.uploaded}
        onDeleted={onDocuments.deleted}
      />
    </StepForm>
  );
}

// ---------------------------------------------------------------------------------------
// 4. Specializations and languages
// ---------------------------------------------------------------------------------------
export function ExpertiseStep({ app, onSaved, onBack }: StepProps) {
  const t = useTranslations("pandit.apply");
  const err = useErr();
  const names = useTranslations("pandit.constants");
  const [specializations, setSpecs] = useState<string[]>(app.specializations);
  const [languages, setLangs] = useState<string[]>(app.languages);
  const [errors, setErrors] = useState<ReturnType<typeof validateExpertise>>({});
  const { busy, error, run } = useApiAction();
  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter((x) => x !== value) : [...list, value];

  return (
    <StepForm
      title={t("steps.expertise")}
      busy={busy}
      error={error}
      onBack={onBack}
      onSubmit={async () => {
        const e = validateExpertise({ specializations, languages });
        setErrors(e);
        if (hasErrors(e)) return;
        const result = await run(() =>
          panditApi.updateApplication({ specializations, languages }),
        );
        if (result.ok) onSaved(result.value);
      }}
    >
      <fieldset>
        <legend className="mb-1 type-label text-ctx-heading">
          {t("expertise.specializations")}
        </legend>
        <p className="mb-3 type-body-sm text-ctx-muted">
          {t("expertise.specializationsHint")}
        </p>
        <div className="flex flex-wrap gap-2">
          {SPECIALIZATIONS.map((s) => (
            <Pill
              key={s}
              selected={specializations.includes(s)}
              onClick={() => setSpecs((list) => toggle(list, s))}
            >
              {names(`specializations.${s}`)}
            </Pill>
          ))}
        </div>
        {errors.specializations ? (
          <p role="alert" className="mt-2 type-body-sm text-ctx-error">
            {err(errors.specializations)}
          </p>
        ) : null}
      </fieldset>
      <fieldset>
        <legend className="mb-1 type-label text-ctx-heading">
          {t("expertise.languages")}
        </legend>
        <p className="mb-3 type-body-sm text-ctx-muted">{t("expertise.languagesHint")}</p>
        <div className="flex flex-wrap gap-2">
          {LANGUAGES.map((l) => (
            <Pill
              key={l}
              selected={languages.includes(l)}
              onClick={() => setLangs((list) => toggle(list, l))}
            >
              {names(`languages.${l}`)}
            </Pill>
          ))}
        </div>
        {errors.languages ? (
          <p role="alert" className="mt-2 type-body-sm text-ctx-error">
            {err(errors.languages)}
          </p>
        ) : null}
      </fieldset>
    </StepForm>
  );
}

// ---------------------------------------------------------------------------------------
// 5. Service area: map pin + radius
// ---------------------------------------------------------------------------------------
export function AreaStep({ app, onSaved, onBack }: StepProps) {
  const t = useTranslations("pandit.apply");
  const err = useErr();
  const [v, setV] = useState<AreaValues>(() => areaFromApp(app));
  const [mapFailed, setMapFailed] = useState(false);
  const [errors, setErrors] = useState<ReturnType<typeof validateArea>>({});
  const { busy, error, run } = useApiAction();
  const round = (n: number) => Math.round(n * 1e6) / 1e6;

  return (
    <StepForm
      title={t("steps.area")}
      busy={busy}
      error={error}
      onBack={onBack}
      onSubmit={async () => {
        const e = validateArea(v);
        setErrors(e);
        if (hasErrors(e)) return;
        const result = await run(() => panditApi.updateApplication(areaPayload(v)));
        if (result.ok) onSaved(result.value);
      }}
    >
      <p className="type-body-sm text-ctx-muted">{t("area.intro")}</p>
      {mapFailed ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <p className="type-body-sm text-ctx-muted sm:col-span-2">
            {t("area.mapFailed")}
          </p>
          <Field label={t("area.latitude")}>
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={v.latitude ?? ""}
                onChange={(e) =>
                  setV((s) => ({
                    ...s,
                    latitude: e.target.value === "" ? null : Number(e.target.value),
                  }))
                }
              />
            )}
          </Field>
          <Field label={t("area.longitude")}>
            {(p) => (
              <Input
                {...p}
                inputMode="decimal"
                value={v.longitude ?? ""}
                onChange={(e) =>
                  setV((s) => ({
                    ...s,
                    longitude: e.target.value === "" ? null : Number(e.target.value),
                  }))
                }
              />
            )}
          </Field>
        </div>
      ) : (
        <LazyAddressMap
          latitude={v.latitude}
          longitude={v.longitude}
          label={t("area.mapLabel")}
          radiusKm={Number(v.radiusKm) > 0 ? Number(v.radiusKm) : null}
          onPick={(lat, lng) =>
            setV((s) => ({ ...s, latitude: round(lat), longitude: round(lng) }))
          }
          onError={() => setMapFailed(true)}
          fallback={<Skeleton className="h-64 w-full rounded-lg sm:h-80" />}
        />
      )}
      {errors.location ? (
        <p role="alert" className="type-body-sm text-ctx-error">
          {err(errors.location === "required" ? "pinRequired" : errors.location)}
        </p>
      ) : v.latitude !== null && v.longitude !== null ? (
        <p className="type-body-sm text-ctx-muted">
          {t("area.pinSet", { lat: v.latitude.toFixed(4), lng: v.longitude.toFixed(4) })}
        </p>
      ) : null}
      <Field
        label={t("area.radius")}
        required
        error={err(errors.radiusKm)}
        hint={t("area.radiusHint")}
      >
        {(p) => (
          <div className="flex items-center gap-4">
            <input
              type="range"
              min={1}
              max={100}
              step={1}
              aria-label={t("area.radius")}
              className="h-11 w-full accent-[var(--gold,#c9a227)]"
              value={Number(v.radiusKm) || 1}
              onChange={(e) => setV((s) => ({ ...s, radiusKm: e.target.value }))}
            />
            <Input
              {...p}
              inputMode="numeric"
              maxLength={3}
              className="max-w-28"
              value={v.radiusKm}
              onChange={(e) => setV((s) => ({ ...s, radiusKm: e.target.value }))}
            />
          </div>
        )}
      </Field>
      <Field
        label={t("area.addressText")}
        hint={t("area.addressTextHint")}
        error={err(errors.addressText)}
      >
        {(p) => (
          <Input
            {...p}
            maxLength={LIMITS.serviceAddressText + 20}
            value={v.addressText}
            onChange={(e) => setV((s) => ({ ...s, addressText: e.target.value }))}
          />
        )}
      </Field>
    </StepForm>
  );
}

// ---------------------------------------------------------------------------------------
// 6. Bank
// ---------------------------------------------------------------------------------------
export function BankStep({ app, onSaved, onBack, nextLabel }: StepProps) {
  const t = useTranslations("pandit.apply");
  const err = useErr();
  const [v, setV] = useState<BankValues>(() => bankFromApp(app));
  const [errors, setErrors] = useState<ReturnType<typeof validateBank>>({});
  const { busy, error, run } = useApiAction();
  const set = <K extends keyof BankValues>(k: K, value: string) =>
    setV((s) => ({ ...s, [k]: value }));
  const hasExisting = app.bank !== null;

  return (
    <StepForm
      title={t("steps.bank")}
      nextLabel={nextLabel}
      busy={busy}
      error={error}
      onBack={onBack}
      onSubmit={async () => {
        const e = validateBank(v, app.bank);
        setErrors(e);
        if (hasErrors(e)) return;
        // Existing account and no new number typed: keep it, nothing to send.
        if (hasExisting && v.accountNumber.trim() === "") return onSaved(app);
        const result = await run(() => panditApi.saveBank(bankPayload(v)));
        if (result.ok) {
          onSaved({ ...app, bank: result.value });
        }
      }}
    >
      <p className="type-body-sm text-ctx-muted">{t("bank.intro")}</p>
      {app.bank ? (
        <p className="type-body-sm text-ctx-body" data-testid="bank-saved">
          {t("bank.saved", {
            last4: app.bank.last4,
            status: t(`bank.status.${app.bank.status}`),
          })}
        </p>
      ) : null}
      <Field label={t("bank.accountHolder")} required error={err(errors.accountHolder)}>
        {(p) => (
          <Input
            {...p}
            autoComplete="off"
            value={v.accountHolder}
            onChange={(e) => set("accountHolder", e.target.value)}
          />
        )}
      </Field>
      <Field
        label={t("bank.accountNumber")}
        required={!hasExisting}
        error={err(errors.accountNumber)}
        hint={hasExisting ? t("bank.accountNumberKeep") : undefined}
      >
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            autoComplete="off"
            maxLength={18}
            value={v.accountNumber}
            onChange={(e) => set("accountNumber", e.target.value)}
          />
        )}
      </Field>
      <Field
        label={t("bank.confirmAccountNumber")}
        required={!hasExisting}
        error={err(errors.confirmAccountNumber)}
      >
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            autoComplete="off"
            maxLength={18}
            value={v.confirmAccountNumber}
            onChange={(e) => set("confirmAccountNumber", e.target.value)}
          />
        )}
      </Field>
      <div className="grid gap-6 sm:grid-cols-2">
        <Field
          label={t("bank.ifsc")}
          required
          error={err(errors.ifsc)}
          hint={t("bank.ifscHint")}
        >
          {(p) => (
            <Input
              {...p}
              autoComplete="off"
              autoCapitalize="characters"
              maxLength={11}
              value={v.ifsc}
              onChange={(e) => set("ifsc", e.target.value.toUpperCase())}
            />
          )}
        </Field>
        <Field label={t("bank.bankName")}>
          {(p) => (
            <Input
              {...p}
              value={v.bankName}
              onChange={(e) => set("bankName", e.target.value)}
            />
          )}
        </Field>
      </div>
    </StepForm>
  );
}

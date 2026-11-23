"use client";

import { PlusIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState, type FormEvent, type ReactNode } from "react";
import { LazyAddressMap } from "@/components/account/address-map-lazy";
import { ErrorNotice } from "@/components/account/feedback";
import { DocumentUploader } from "@/components/pandit/document-uploader";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Pill } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import type { HiringApplication } from "@/lib/api/hiring";
import type { DocumentSummary } from "@/lib/api/pandit";
import {
  areaFromApp,
  areaPayload,
  contactFromApp,
  contactPayload,
  educationFromApp,
  educationPayload,
  hasErrors,
  identityPayload,
  personalFromApp,
  personalPayload,
  schedulePayload,
  validateArea,
  validateContact,
  validateEducation,
  validateExpertise,
  validateIdentity,
  validatePersonal,
  validateSchedule,
  type AreaValues,
  type ContactValues,
  type EducationValues,
  type IdentityValues,
  type PersonalValues,
} from "@/lib/hiring/application";
import { hiringApi } from "@/lib/hiring/client";
import { INDIA_STATES } from "@/lib/india-states";
import { LANGUAGES, LIMITS, SPECIALIZATIONS } from "@/lib/pandit-constants";
import { WeeklyScheduleFields } from "./weekly-schedule-fields";

export interface HiringStepProps {
  app: HiringApplication;
  /** Called with the fresh application after a successful save; the form then advances. */
  onSaved: (app: HiringApplication) => void;
  onBack?: () => void;
  onDocuments: {
    uploaded: (doc: DocumentSummary) => void;
    deleted: (id: string) => void;
  };
}

/** Public uploads go through the token-authenticated hiring client. */
const uploadProps = {
  upload: (kind: Parameters<typeof hiringApi.uploadDocument>[0], file: File) =>
    hiringApi.uploadDocument(kind, file),
  remove: (id: string) => hiringApi.deleteDocument(id),
};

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
  const t = useTranslations("hiring.form");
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

/** Validation keys (from lib/hiring/application) -> translated messages. */
function useErr() {
  const e = useTranslations("hiring.errors");
  return (key?: string) => (key ? e(key as "required") : undefined);
}

const hasUsableDoc = (docs: readonly DocumentSummary[], kind: string) =>
  docs.some((d) => d.kind === kind && d.review !== "rejected");

// ---------------------------------------------------------------------------------------
// 1. Contact
// ---------------------------------------------------------------------------------------
export function ContactStep({ app, onSaved, onBack }: HiringStepProps) {
  const t = useTranslations("hiring.form");
  const p = useTranslations("pandit.apply");
  const err = useErr();
  const [v, setV] = useState<ContactValues>(() => contactFromApp(app));
  const [errors, setErrors] = useState<ReturnType<typeof validateContact>>({});
  const { busy, error, run } = useApiAction();
  const set = <K extends keyof ContactValues>(k: K, value: string) =>
    setV((s) => ({ ...s, [k]: value }));

  return (
    <StepForm
      title={t("steps.contact")}
      busy={busy}
      error={error}
      onBack={onBack}
      onSubmit={async () => {
        const e = validateContact(v);
        setErrors(e);
        if (hasErrors(e)) return;
        const result = await run(() => hiringApi.update(contactPayload(v)));
        if (result.ok) onSaved(result.value);
      }}
    >
      <p className="type-body-sm text-ctx-muted">{t("contact.intro")}</p>
      <Field label={p("personal.fullName")} required error={err(errors.fullName)}>
        {(f) => (
          <Input
            {...f}
            autoComplete="name"
            maxLength={LIMITS.fullName + 20}
            value={v.fullName}
            onChange={(e) => set("fullName", e.target.value)}
          />
        )}
      </Field>
      <div className="grid gap-6 sm:grid-cols-2">
        <Field
          label={t("contact.phone")}
          required
          error={err(errors.phone)}
          hint={t("contact.phoneHint")}
        >
          {(f) => (
            <Input
              {...f}
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              maxLength={20}
              value={v.phone}
              onChange={(e) => set("phone", e.target.value)}
            />
          )}
        </Field>
        <Field
          label={t("contact.email")}
          error={err(errors.email)}
          hint={t("contact.emailHint")}
        >
          {(f) => (
            <Input
              {...f}
              type="email"
              inputMode="email"
              autoComplete="email"
              maxLength={160}
              value={v.email}
              onChange={(e) => set("email", e.target.value)}
            />
          )}
        </Field>
        <Field label={t("contact.city")} required error={err(errors.city)}>
          {(f) => (
            <Input
              {...f}
              autoComplete="address-level2"
              maxLength={90}
              value={v.city}
              onChange={(e) => set("city", e.target.value)}
            />
          )}
        </Field>
        <Field label={t("contact.state")} required error={err(errors.state)}>
          {(f) => (
            <Select
              {...f}
              autoComplete="address-level1"
              value={v.state}
              onChange={(e) => set("state", e.target.value)}
            >
              <option value="">{t("contact.stateNone")}</option>
              {INDIA_STATES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>
    </StepForm>
  );
}

// ---------------------------------------------------------------------------------------
// 2. Personal
// ---------------------------------------------------------------------------------------
export function PersonalStep({ app, onSaved, onBack }: HiringStepProps) {
  const t = useTranslations("hiring.form");
  const p = useTranslations("pandit.apply");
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
        const result = await run(() => hiringApi.update(personalPayload(v)));
        if (result.ok) onSaved(result.value);
      }}
    >
      <div className="grid gap-6 sm:grid-cols-2">
        <Field
          label={p("personal.dateOfBirth")}
          required
          error={err(errors.dateOfBirth)}
          hint={p("personal.dateOfBirthHint")}
        >
          {(f) => (
            <Input
              {...f}
              type="date"
              autoComplete="bday"
              value={v.dateOfBirth}
              onChange={(e) => set("dateOfBirth", e.target.value)}
            />
          )}
        </Field>
        <Field label={p("personal.gender")}>
          {(f) => (
            <Select
              {...f}
              value={v.gender}
              onChange={(e) => set("gender", e.target.value as PersonalValues["gender"])}
            >
              <option value="">{p("personal.genderNone")}</option>
              <option value="male">{p("personal.male")}</option>
              <option value="female">{p("personal.female")}</option>
              <option value="other">{p("personal.other")}</option>
            </Select>
          )}
        </Field>
      </div>
      <Field
        label={p("personal.bio")}
        hint={p("personal.bioHint")}
        error={err(errors.bio)}
      >
        {(f) => (
          <Textarea
            {...f}
            maxLength={LIMITS.bio + 50}
            value={v.bio}
            onChange={(e) => set("bio", e.target.value)}
          />
        )}
      </Field>
    </StepForm>
  );
}

// ---------------------------------------------------------------------------------------
// 3. Documents: photo, Aadhaar (+ number), PAN (+ number)
// ---------------------------------------------------------------------------------------
export function DocumentsStep({ app, onSaved, onBack, onDocuments }: HiringStepProps) {
  const t = useTranslations("hiring.form");
  const p = useTranslations("pandit.apply");
  const err = useErr();
  const [v, setV] = useState<IdentityValues>({ aadhaarNumber: "", panNumber: "" });
  const [errors, setErrors] = useState<
    ReturnType<typeof validateIdentity> & {
      photo?: string;
      aadhaar?: string;
      pan?: string;
    }
  >({});
  const { busy, error, run } = useApiAction();

  return (
    <StepForm
      title={t("steps.documents")}
      busy={busy}
      error={error}
      onBack={onBack}
      onSubmit={async () => {
        const e: typeof errors = validateIdentity(v, {
          aadhaarProvided: app.aadhaarProvided,
          panProvided: app.panLast4 !== null,
        });
        if (!hasUsableDoc(app.documents, "photo")) e.photo = "uploadRequired";
        if (!hasUsableDoc(app.documents, "aadhaar")) e.aadhaar = "uploadRequired";
        if (!hasUsableDoc(app.documents, "pan")) e.pan = "uploadRequired";
        setErrors(e);
        if (hasErrors(e)) return;
        const payload = identityPayload(v);
        if (Object.keys(payload).length === 0) return onSaved(app);
        const result = await run(() => hiringApi.update(payload));
        if (result.ok) {
          setV({ aadhaarNumber: "", panNumber: "" });
          onSaved(result.value);
        }
      }}
    >
      <p className="type-body-sm text-ctx-muted">{t("documents.privacy")}</p>
      <div className="flex flex-col gap-2">
        <DocumentUploader
          kind="photo"
          documents={app.documents}
          onUploaded={onDocuments.uploaded}
          onDeleted={onDocuments.deleted}
          {...uploadProps}
        />
        {errors.photo ? (
          <p role="alert" className="type-body-sm text-ctx-error">
            {err(errors.photo)}
          </p>
        ) : null}
      </div>
      <Field
        label={p("identity.aadhaarNumber")}
        required={!app.aadhaarProvided}
        error={err(errors.aadhaarNumber)}
        hint={
          app.aadhaarProvided ? p("identity.aadhaarSaved") : p("identity.aadhaarHint")
        }
      >
        {(f) => (
          <Input
            {...f}
            inputMode="numeric"
            autoComplete="off"
            maxLength={14}
            value={v.aadhaarNumber}
            onChange={(e) => setV((s) => ({ ...s, aadhaarNumber: e.target.value }))}
          />
        )}
      </Field>
      <div className="flex flex-col gap-2">
        <DocumentUploader
          kind="aadhaar"
          documents={app.documents}
          onUploaded={onDocuments.uploaded}
          onDeleted={onDocuments.deleted}
          {...uploadProps}
        />
        {errors.aadhaar ? (
          <p role="alert" className="type-body-sm text-ctx-error">
            {err(errors.aadhaar)}
          </p>
        ) : null}
      </div>
      <Field
        label={p("identity.panNumber")}
        required={app.panLast4 === null}
        error={err(errors.panNumber)}
        hint={
          app.panLast4
            ? p("identity.panSaved", { last4: app.panLast4 })
            : p("identity.panHint")
        }
      >
        {(f) => (
          <Input
            {...f}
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
      <div className="flex flex-col gap-2">
        <DocumentUploader
          kind="pan"
          documents={app.documents}
          onUploaded={onDocuments.uploaded}
          onDeleted={onDocuments.deleted}
          {...uploadProps}
        />
        {errors.pan ? (
          <p role="alert" className="type-body-sm text-ctx-error">
            {err(errors.pan)}
          </p>
        ) : null}
      </div>
    </StepForm>
  );
}

// ---------------------------------------------------------------------------------------
// 4. Professional: education, experience, specializations, languages
// ---------------------------------------------------------------------------------------
export function ProfessionalStep({ app, onSaved, onBack, onDocuments }: HiringStepProps) {
  const t = useTranslations("hiring.form");
  const p = useTranslations("pandit.apply");
  const names = useTranslations("pandit.constants");
  const err = useErr();
  const [v, setV] = useState<EducationValues>(() => {
    const initial = educationFromApp(app);
    return initial.entries.length
      ? initial
      : { ...initial, entries: [{ degree: "", institution: "", year: "" }] };
  });
  const [specializations, setSpecs] = useState<string[]>(app.specializations);
  const [languages, setLangs] = useState<string[]>(app.languages);
  const [errors, setErrors] = useState<ReturnType<typeof validateEducation>>({
    fields: {},
    entries: [],
  });
  const [expertise, setExpertise] = useState<ReturnType<typeof validateExpertise>>({});
  const { busy, error, run } = useApiAction();
  const toggle = (list: string[], value: string) =>
    list.includes(value) ? list.filter((x) => x !== value) : [...list, value];
  const setEntry = (i: number, key: "degree" | "institution" | "year", value: string) =>
    setV((s) => ({
      ...s,
      entries: s.entries.map((e, idx) => (idx === i ? { ...e, [key]: value } : e)),
    }));

  return (
    <StepForm
      title={t("steps.professional")}
      busy={busy}
      error={error}
      onBack={onBack}
      onSubmit={async () => {
        const e = validateEducation(v);
        const x = validateExpertise({ specializations, languages });
        setErrors(e);
        setExpertise(x);
        if (hasErrors(e.fields) || e.entries.some(hasErrors) || hasErrors(x)) return;
        const result = await run(() =>
          hiringApi.update({ ...educationPayload(v), specializations, languages }),
        );
        if (result.ok) onSaved(result.value);
      }}
    >
      <fieldset className="flex flex-col gap-4">
        <legend className="mb-2 type-label text-ctx-heading">
          {p("experience.educationTitle")}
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
              label={p("experience.degree")}
              required
              error={err(errors.entries[i]?.degree)}
            >
              {(f) => (
                <Input
                  {...f}
                  value={entry.degree}
                  onChange={(e) => setEntry(i, "degree", e.target.value)}
                />
              )}
            </Field>
            <Field
              className="sm:col-span-2"
              label={p("experience.institution")}
              required
              error={err(errors.entries[i]?.institution)}
            >
              {(f) => (
                <Input
                  {...f}
                  value={entry.institution}
                  onChange={(e) => setEntry(i, "institution", e.target.value)}
                />
              )}
            </Field>
            <Field
              label={p("experience.year")}
              required
              error={err(errors.entries[i]?.year)}
            >
              {(f) => (
                <Input
                  {...f}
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
                  {p("experience.removeEntry")}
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
              {p("experience.addEntry")}
            </Button>
          </div>
        ) : null}
      </fieldset>
      <Field
        label={p("experience.years")}
        required
        error={err(errors.fields.experienceYears)}
        hint={p("experience.yearsHint")}
      >
        {(f) => (
          <Input
            {...f}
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
        {...uploadProps}
      />
      <DocumentUploader
        kind="experience"
        documents={app.documents}
        onUploaded={onDocuments.uploaded}
        onDeleted={onDocuments.deleted}
        {...uploadProps}
      />
      <fieldset>
        <legend className="mb-1 type-label text-ctx-heading">
          {p("expertise.specializations")}
        </legend>
        <p className="mb-3 type-body-sm text-ctx-muted">
          {p("expertise.specializationsHint")}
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
        {expertise.specializations ? (
          <p role="alert" className="mt-2 type-body-sm text-ctx-error">
            {err(expertise.specializations)}
          </p>
        ) : null}
      </fieldset>
      <fieldset>
        <legend className="mb-1 type-label text-ctx-heading">
          {p("expertise.languages")}
        </legend>
        <p className="mb-3 type-body-sm text-ctx-muted">{p("expertise.languagesHint")}</p>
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
        {expertise.languages ? (
          <p role="alert" className="mt-2 type-body-sm text-ctx-error">
            {err(expertise.languages)}
          </p>
        ) : null}
      </fieldset>
    </StepForm>
  );
}

// ---------------------------------------------------------------------------------------
// 5. Service area: map pin + radius circle
// ---------------------------------------------------------------------------------------
export function AreaStep({ app, onSaved, onBack }: HiringStepProps) {
  const t = useTranslations("hiring.form");
  const p = useTranslations("pandit.apply");
  const err = useErr();
  const [v, setV] = useState<AreaValues>(() => areaFromApp(app));
  const [mapFailed, setMapFailed] = useState(false);
  const [errors, setErrors] = useState<ReturnType<typeof validateArea>>({});
  const { busy, error, run } = useApiAction();
  const round = (n: number) => Math.round(n * 1e6) / 1e6;
  const setCoord = (key: "latitude" | "longitude", value: string) =>
    setV((s) => ({ ...s, [key]: value === "" ? null : Number(value) }));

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
        const result = await run(() => hiringApi.update(areaPayload(v)));
        if (result.ok) onSaved(result.value);
      }}
    >
      <p className="type-body-sm text-ctx-muted">{p("area.intro")}</p>
      {mapFailed ? (
        <div className="grid gap-4 sm:grid-cols-2">
          <p className="type-body-sm text-ctx-muted sm:col-span-2">
            {p("area.mapFailed")}
          </p>
          <Field label={p("area.latitude")}>
            {(f) => (
              <Input
                {...f}
                inputMode="decimal"
                value={v.latitude ?? ""}
                onChange={(e) => setCoord("latitude", e.target.value)}
              />
            )}
          </Field>
          <Field label={p("area.longitude")}>
            {(f) => (
              <Input
                {...f}
                inputMode="decimal"
                value={v.longitude ?? ""}
                onChange={(e) => setCoord("longitude", e.target.value)}
              />
            )}
          </Field>
        </div>
      ) : (
        <LazyAddressMap
          latitude={v.latitude}
          longitude={v.longitude}
          label={p("area.mapLabel")}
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
          {p("area.pinSet", { lat: v.latitude.toFixed(4), lng: v.longitude.toFixed(4) })}
        </p>
      ) : null}
      <div className="grid gap-6 sm:grid-cols-2">
        <Field
          label={p("area.radius")}
          required
          error={err(errors.radiusKm)}
          hint={p("area.radiusHint")}
        >
          {(f) => (
            <Input
              {...f}
              inputMode="numeric"
              maxLength={3}
              value={v.radiusKm}
              onChange={(e) => setV((s) => ({ ...s, radiusKm: e.target.value }))}
            />
          )}
        </Field>
        <Field
          label={p("area.addressText")}
          error={err(errors.addressText)}
          hint={p("area.addressTextHint")}
        >
          {(f) => (
            <Input
              {...f}
              maxLength={LIMITS.serviceAddressText + 50}
              value={v.addressText}
              onChange={(e) => setV((s) => ({ ...s, addressText: e.target.value }))}
            />
          )}
        </Field>
      </div>
    </StepForm>
  );
}

// ---------------------------------------------------------------------------------------
// 6. Weekly schedule
// ---------------------------------------------------------------------------------------
export function ScheduleStep({ app, onSaved, onBack }: HiringStepProps) {
  const t = useTranslations("hiring.form");
  const days = useTranslations("pandit.availability");
  const [windows, setWindows] = useState(app.weeklyAvailability);
  const [problem, setProblem] = useState<string | null>(null);
  const { busy, error, run } = useApiAction();

  return (
    <StepForm
      title={t("steps.schedule")}
      busy={busy}
      error={error}
      onBack={onBack}
      onSubmit={async () => {
        const found = validateSchedule(windows);
        if (!found.ok) {
          setProblem(
            found.reason === "empty"
              ? t("schedule.empty")
              : days(`problems.${found.reason}`, {
                  day: days(
                    `days.${(["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const)[found.weekday]}`,
                  ),
                }),
          );
          return;
        }
        setProblem(null);
        const result = await run(() => hiringApi.update(schedulePayload(windows)));
        if (result.ok) onSaved(result.value);
      }}
    >
      <p className="type-body-sm text-ctx-muted">{t("schedule.intro")}</p>
      <WeeklyScheduleFields
        windows={windows}
        onChange={(next) => {
          setProblem(null);
          setWindows(next);
        }}
      />
      {problem ? <ErrorNotice>{problem}</ErrorNotice> : null}
    </StepForm>
  );
}

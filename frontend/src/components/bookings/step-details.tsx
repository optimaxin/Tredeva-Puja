"use client";

import { useTranslations } from "next-intl";
import { useCallback } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import { Link } from "@/i18n/navigation";
import { identityApi, type FamilyMember } from "@/lib/api/identity";
import {
  BOOKING_LANGUAGES,
  DETAIL_LIMITS,
  validateDetails,
  type BookingDraft,
  type BookingLanguage,
} from "@/lib/bookings/stepper";

/** Step 4: who the puja is for, the sankalp name and gotra, the language and any notes. */
export function StepDetails({
  draft,
  onChange,
}: {
  draft: BookingDraft;
  onChange: (patch: Partial<BookingDraft>) => void;
}) {
  const t = useTranslations("booking.flow.details");
  const tr = useTranslations("account.family.relations");
  const describe = useIdentityErrorMessage();
  const load = useCallback(() => identityApi.listFamilyMembers(), []);
  const { state, reload } = useResource<FamilyMember[]>(load);
  const members = state.status === "ready" ? state.data : [];
  const errors = validateDetails(draft);

  function pickMember(id: string) {
    const member = members.find((m) => m.id === id);
    // Choosing someone fills the sankalp name and gotra; both stay editable.
    onChange(
      member
        ? {
            familyMemberId: member.id,
            sankalpName: member.name,
            gotra: member.gotra ?? draft.gotra,
          }
        : { familyMemberId: null },
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <div>
        <h2 className="type-h2 text-ctx-heading">{t("title")}</h2>
        <p className="mt-2 type-body text-ctx-body">{t("lead")}</p>
      </div>

      {state.status === "error" ? (
        <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
          {t("familyLoadError")} {describe(state.error)}
        </ErrorNotice>
      ) : (
        <Field label={t("member")} hint={t("memberHint")}>
          {(p) => (
            <Select
              {...p}
              value={draft.familyMemberId ?? ""}
              disabled={state.status === "loading"}
              onChange={(e) => pickMember(e.target.value)}
            >
              <option value="">{t("memberNone")}</option>
              {members.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name} ({tr(m.relation)})
                </option>
              ))}
            </Select>
          )}
        </Field>
      )}
      <p className="-mt-3 type-body-sm text-ctx-muted">
        <Link href="/account/family" className="underline">
          {t("manageFamily")}
        </Link>
      </p>

      <Field
        label={t("sankalp")}
        hint={t("sankalpHint")}
        error={
          errors.sankalpName
            ? t("tooLong", { max: DETAIL_LIMITS.sankalpName })
            : undefined
        }
      >
        {(p) => (
          <Input
            {...p}
            value={draft.sankalpName}
            maxLength={DETAIL_LIMITS.sankalpName + 20}
            onChange={(e) => onChange({ sankalpName: e.target.value })}
          />
        )}
      </Field>

      <Field
        label={t("gotra")}
        error={errors.gotra ? t("tooLong", { max: DETAIL_LIMITS.gotra }) : undefined}
      >
        {(p) => (
          <Input
            {...p}
            value={draft.gotra}
            onChange={(e) => onChange({ gotra: e.target.value })}
          />
        )}
      </Field>

      <Field label={t("language")} hint={t("languageHint")} required>
        {(p) => (
          <Select
            {...p}
            value={draft.language}
            onChange={(e) => onChange({ language: e.target.value as BookingLanguage })}
          >
            {BOOKING_LANGUAGES.map((l) => (
              <option key={l} value={l}>
                {t(`languages.${l}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>

      <Field
        label={t("notes")}
        hint={t("notesHint")}
        error={errors.notes ? t("tooLong", { max: DETAIL_LIMITS.notes }) : undefined}
      >
        {(p) => (
          <Textarea
            {...p}
            value={draft.notes}
            onChange={(e) => onChange({ notes: e.target.value })}
          />
        )}
      </Field>
    </div>
  );
}

"use client";

import { useTranslations } from "next-intl";
import { PlusIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { FamilyForm } from "@/components/account/family-form";
import { useResource } from "@/components/account/use-resource";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import {
  identityApi,
  MAX_FAMILY_MEMBERS,
  type FamilyMember,
  type FamilyMemberInput,
  type Me,
} from "@/lib/api/identity";
import { emptyFamilyForm } from "@/lib/validation/family";
import {
  BOOKING_LANGUAGES,
  DETAIL_LIMITS,
  validateDetails,
  type BookingDraft,
  type BookingLanguage,
} from "@/lib/bookings/stepper";

/**
 * Step 4: who the puja is for (default: the customer themself), the sankalp name and gotra, the language and any notes.
 * A new family member is added in a form on this same step and saved straight away: nobody is sent to another page.
 */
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
  const { state, reload, refresh } = useResource<FamilyMember[]>(load);
  const loadMe = useCallback(() => identityApi.getMe(), []);
  const { state: meState } = useResource<Me>(loadMe);
  const members = state.status === "ready" ? state.data : [];
  const myName = meState.status === "ready" ? (meState.data.displayName ?? "") : "";
  const errors = validateDetails(draft);
  const [adding, setAdding] = useState(false);
  const prefilled = useRef(false);

  // "For myself" is the default: once, fill the sankalp name with the customer's own name (still editable).
  useEffect(() => {
    if (prefilled.current || meState.status !== "ready") return;
    prefilled.current = true;
    if (!draft.familyMemberId && !draft.sankalpName && myName) {
      onChange({ sankalpName: myName });
    }
  }, [meState.status, myName, draft.familyMemberId, draft.sankalpName, onChange]);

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
        : {
            // Back to "For myself": the customer's own name, and no one else's gotra.
            familyMemberId: null,
            sankalpName: myName,
            gotra: draft.familyMemberId ? "" : draft.gotra,
          },
    );
  }

  async function addMember(input: FamilyMemberInput) {
    const created = await identityApi.createFamilyMember(input);
    await refresh().catch(() => undefined);
    onChange({
      familyMemberId: created.id,
      sankalpName: created.name,
      gotra: created.gotra ?? "",
    });
    setAdding(false);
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
      {adding ? (
        <FamilyForm
          mode="add"
          initial={emptyFamilyForm()}
          onSubmit={addMember}
          onCancel={() => setAdding(false)}
        />
      ) : state.status === "ready" && members.length < MAX_FAMILY_MEMBERS ? (
        <Button
          type="button"
          variant="secondary-light"
          className="-mt-2 self-start"
          onClick={() => setAdding(true)}
        >
          <PlusIcon aria-hidden="true" className="size-5" />
          {t("addMember")}
        </Button>
      ) : null}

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

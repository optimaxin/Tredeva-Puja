"use client";

import { CheckIcon, CircleDashedIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ErrorNotice, SuccessNotice } from "@/components/account/feedback";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select, Textarea } from "@/components/ui/field";
import {
  adminTemplesApi as defaultApi,
  type AdminTemplesApi,
} from "@/lib/api/admin-temples";
import { IdentityApiError } from "@/lib/api/identity";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { INDIA_STATES } from "@/lib/india-states";
import {
  bankProblems,
  emptyBankDraft,
  emptyLinkedDraft,
  isMissingKey,
  linkedProblems,
  missingStepsFromDetails,
  toBankInput,
  toLinkedInput,
  type BankDraft,
  type LinkedDraft,
} from "@/lib/temples/admin-form";
import { safeRecordingUrl } from "@/lib/temples/stream";
import {
  BUSINESS_TYPES,
  DOCUMENT_KINDS,
  type AdminTempleDetail,
  type DocumentKind,
  type LinkedAccount,
  type LinkedAccountStatus,
  type OnboardingStep,
  type TempleOnboarding as OnboardingView,
} from "@/lib/temples/types";

type Api = Pick<AdminTemplesApi, "temples">;
type Update = (next: AdminTempleDetail) => void;

/** 5 MB, the API's cap for the trust document. */
export const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
export const DOCUMENT_TYPES = [
  "application/pdf",
  "image/jpeg",
  "image/png",
  "image/webp",
];

/** Which of the five steps are done, as the API reports them. */
export const stepsDone = (temple: AdminTempleDetail): Record<OnboardingStep, boolean> =>
  temple.onboarding.steps;

const withOnboarding = (
  temple: AdminTempleDetail,
  onboarding: OnboardingView,
  patch: Partial<AdminTempleDetail> = {},
): AdminTempleDetail => ({ ...temple, ...patch, onboarding });

function StepShell({
  n,
  title,
  done,
  children,
  testId,
}: {
  n: number;
  title: string;
  done: boolean;
  children: ReactNode;
  testId: string;
}) {
  const t = useTranslations("adminTemples.onboarding");
  const id = useId();
  return (
    <li>
      <Card className="flex flex-col gap-4" data-testid={testId} aria-labelledby={id}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 id={id} className="type-h3 text-ctx-heading">
            {n}. {title}
          </h3>
          <Badge variant={done ? "success" : "neutral"}>
            {done ? (
              <CheckIcon aria-hidden="true" />
            ) : (
              <CircleDashedIcon aria-hidden="true" />
            )}
            {done ? t("done") : t("todo")}
          </Badge>
        </div>
        {children}
      </Card>
    </li>
  );
}

function DocumentStep({
  temple,
  api,
  onUpdate,
}: {
  temple: AdminTempleDetail;
  api: Api;
  onUpdate: Update;
}) {
  const t = useTranslations("adminTemples.onboarding.document");
  const locale = useLocale();
  const { busy, error, run } = useApiAction();
  const link = useApiAction();
  const doc = temple.onboarding.document;
  const hasDoc = doc.uploadedAt !== null;
  const file = useRef<HTMLInputElement>(null);
  const [kind, setKind] = useState<DocumentKind>(DOCUMENT_KINDS[0]);
  const [regNo, setRegNo] = useState(temple.registrationNo ?? "");
  const [picked, setPicked] = useState<File | null>(null);
  const [fileProblem, setFileProblem] = useState<string | null>(null);
  const [signed, setSigned] = useState<{ url: string; expiresAt: string } | null>(null);

  // Drop the link the moment it expires (it lives 5 minutes, only in this component's state).
  useEffect(() => {
    if (!signed) return;
    const ms = new Date(signed.expiresAt).getTime() - Date.now();
    const timer = setTimeout(() => setSigned(null), Math.max(ms, 0));
    return () => clearTimeout(timer);
  }, [signed]);

  function pick(f: File | undefined) {
    setPicked(null);
    setFileProblem(null);
    if (!f) return;
    if (!DOCUMENT_TYPES.includes(f.type)) return setFileProblem(t("badType"));
    if (f.size > MAX_DOCUMENT_BYTES) return setFileProblem(t("tooBig"));
    setPicked(f);
  }

  async function upload() {
    if (!picked) return;
    const r = await run(() =>
      api.temples.uploadDocument(temple.id, {
        file: picked,
        kind,
        registrationNo: regNo.trim() || undefined,
      }),
    );
    if (r.ok) {
      onUpdate(
        withOnboarding(temple, r.value, {
          registrationNo: regNo.trim() || temple.registrationNo,
        }),
      );
      setPicked(null);
      setSigned(null);
      if (file.current) file.current.value = "";
    }
  }

  async function mint() {
    const r = await link.run(() => api.temples.documentUrl(temple.id));
    if (r.ok) setSigned(r.value);
  }

  const href = signed ? safeRecordingUrl(signed.url) : null;
  const knownKind = (DOCUMENT_KINDS as readonly string[]).includes(doc.kind ?? "")
    ? (doc.kind as DocumentKind)
    : "other";

  return (
    <StepShell
      n={1}
      title={t("title")}
      done={temple.onboarding.steps.trust_document}
      testId="step-document"
    >
      <p className="type-body-sm text-ctx-muted">{t("hint")}</p>
      {hasDoc ? (
        <div className="flex flex-col gap-2" data-testid="document-saved">
          <p className="type-body-sm text-ctx-body">
            {t("saved", {
              kind: t(`kinds.${knownKind}`),
              reg: temple.registrationNo ?? "-",
              when: formatDateTimeIst(doc.uploadedAt!, locale),
            })}
          </p>
          {link.error ? <ErrorNotice>{link.error}</ErrorNotice> : null}
          {href ? (
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="type-body-sm underline"
            >
              {t("open")}
            </a>
          ) : (
            <Button
              variant="secondary-light"
              size="sm"
              className="self-start"
              loading={link.busy}
              loadingLabel={t("opening")}
              onClick={() => void mint()}
            >
              {t("view")}
            </Button>
          )}
        </div>
      ) : null}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label={t("kind")}>
          {(p) => (
            <Select
              {...p}
              value={kind}
              onChange={(e) => setKind(e.target.value as DocumentKind)}
            >
              {DOCUMENT_KINDS.map((k) => (
                <option key={k} value={k}>
                  {t(`kinds.${k}`)}
                </option>
              ))}
            </Select>
          )}
        </Field>
        <Field label={t("registrationNo")} required>
          {(p) => (
            <Input
              {...p}
              value={regNo}
              maxLength={80}
              onChange={(e) => setRegNo(e.target.value)}
            />
          )}
        </Field>
        <Field
          label={hasDoc ? t("replace") : t("file")}
          hint={t("fileHint")}
          error={fileProblem ?? undefined}
          className="sm:col-span-2"
        >
          {(p) => (
            <input
              {...p}
              ref={file}
              type="file"
              accept={DOCUMENT_TYPES.join(",")}
              onChange={(e) => pick(e.target.files?.[0])}
              className="block min-h-11 w-full cursor-pointer type-body-sm text-ctx-body file:mr-3 file:min-h-10 file:cursor-pointer"
            />
          )}
        </Field>
      </div>
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <Button
        variant="primary-light"
        className="self-start"
        onClick={() => void upload()}
        loading={busy}
        loadingLabel={t("uploading")}
        disabled={!picked || regNo.trim() === ""}
      >
        {t("upload")}
      </Button>
    </StepShell>
  );
}

function BankStep({
  temple,
  api,
  onUpdate,
}: {
  temple: AdminTempleDetail;
  api: Api;
  onUpdate: Update;
}) {
  const t = useTranslations("adminTemples.onboarding.bank");
  const locale = useLocale();
  const save = useApiAction();
  const verify = useApiAction();
  const bank = temple.onboarding.bank;
  const [draft, setDraft] = useState<BankDraft>({
    ...emptyBankDraft,
    holderName: bank.holderName ?? "",
  });
  const [shownProblems, setShownProblems] = useState(false);
  const [attested, setAttested] = useState(false);
  const problems = bankProblems(draft);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setShownProblems(true);
    if (problems.length > 0) return;
    const r = await save.run(() => api.temples.saveBank(temple.id, toBankInput(draft)));
    if (r.ok) {
      onUpdate(withOnboarding(temple, r.value));
      // The number is write-only: clear both entries the moment it is saved. It never comes back.
      setDraft((d) => ({ ...emptyBankDraft, holderName: d.holderName }));
      setShownProblems(false);
      setAttested(false);
    }
  }

  async function attest() {
    const r = await verify.run(() => api.temples.verifyBank(temple.id));
    if (r.ok) onUpdate(withOnboarding(temple, r.value));
  }

  const problem = (k: (typeof problems)[number]) =>
    shownProblems && problems.includes(k) ? t(`problem.${k}`) : undefined;
  const verifiedAt = bank.verifiedAt;

  return (
    <StepShell
      n={2}
      title={t("title")}
      done={temple.onboarding.steps.bank_verified}
      testId="step-bank"
    >
      <p className="type-body-sm text-ctx-muted">{t("hint")}</p>
      {bank.onFile ? (
        <p className="type-body-sm text-ctx-body" data-testid="bank-saved">
          {t("saved", {
            holder: bank.holderName ?? "-",
            ifsc: bank.ifsc ?? "-",
            last4: bank.last4 ?? "----",
          })}
        </p>
      ) : null}
      <form
        onSubmit={submit}
        className="grid gap-4 sm:grid-cols-2"
        noValidate
        autoComplete="off"
      >
        <Field label={t("holder")} error={problem("holder")} required>
          {(p) => (
            <Input
              {...p}
              autoComplete="off"
              value={draft.holderName}
              onChange={(e) => setDraft({ ...draft, holderName: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("ifsc")} error={problem("ifsc")} required>
          {(p) => (
            <Input
              {...p}
              autoComplete="off"
              autoCapitalize="characters"
              maxLength={11}
              value={draft.ifsc}
              onChange={(e) => setDraft({ ...draft, ifsc: e.target.value.toUpperCase() })}
            />
          )}
        </Field>
        <Field
          label={t("account")}
          hint={t("accountHint")}
          error={problem("account")}
          required
        >
          {(p) => (
            <Input
              {...p}
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              name="temple-bank-number"
              value={draft.accountNumber}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  accountNumber: e.target.value.replace(/\D/g, ""),
                })
              }
            />
          )}
        </Field>
        <Field label={t("confirm")} error={problem("confirm")} required>
          {(p) => (
            <Input
              {...p}
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              name="temple-bank-number-confirm"
              value={draft.confirmAccountNumber}
              onChange={(e) =>
                setDraft({
                  ...draft,
                  confirmAccountNumber: e.target.value.replace(/\D/g, ""),
                })
              }
            />
          )}
        </Field>
        <div className="flex flex-col gap-3 sm:col-span-2">
          {save.error ? <ErrorNotice>{save.error}</ErrorNotice> : null}
          <Button
            type="submit"
            variant="secondary-light"
            className="self-start"
            loading={save.busy}
            loadingLabel={t("saving")}
          >
            {bank.onFile ? t("replace") : t("save")}
          </Button>
        </div>
      </form>

      <div className="flex flex-col gap-3 border-t border-ctx-line pt-4">
        <h4 className="type-label text-ctx-heading">{t("attestTitle")}</h4>
        {verifiedAt ? (
          <p className="type-body-sm text-success-ink" data-testid="bank-verified">
            {t("verified", {
              when: formatDateTimeIst(verifiedAt, locale),
              by: bank.verifiedBy ?? "-",
            })}
          </p>
        ) : null}
        <label className="flex min-h-11 items-start gap-3 type-body text-ctx-heading">
          <input
            type="checkbox"
            checked={attested}
            disabled={!bank.onFile}
            onChange={(e) => setAttested(e.target.checked)}
            className="mt-1 size-5 accent-gold"
          />
          <span>{t("attest", { legalName: temple.legalName })}</span>
        </label>
        {verify.error ? <ErrorNotice>{verify.error}</ErrorNotice> : null}
        <Button
          variant="primary-light"
          className="self-start"
          disabled={!bank.onFile || !attested || verifiedAt !== null}
          loading={verify.busy}
          loadingLabel={t("verifying")}
          onClick={() => void attest()}
        >
          {t("verify")}
        </Button>
        {!bank.onFile ? (
          <p className="type-body-sm text-ctx-muted">{t("needBank")}</p>
        ) : null}
      </div>
    </StepShell>
  );
}

const MIN_NOTES = 10;

function VideoStep({
  temple,
  api,
  onUpdate,
}: {
  temple: AdminTempleDetail;
  api: Api;
  onUpdate: Update;
}) {
  const t = useTranslations("adminTemples.onboarding.video");
  const locale = useLocale();
  const { busy, error, run } = useApiAction();
  const v = temple.onboarding.video;
  const [notes, setNotes] = useState(v.notes ?? "");
  const valid = notes.trim().length >= MIN_NOTES;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!valid) return;
    const r = await run(() => api.temples.saveVideo(temple.id, { notes: notes.trim() }));
    if (r.ok) onUpdate(withOnboarding(temple, r.value));
  }

  return (
    <StepShell
      n={3}
      title={t("title")}
      done={temple.onboarding.steps.video_verified}
      testId="step-video"
    >
      <p className="type-body-sm text-ctx-muted">{t("hint")}</p>
      {v.verifiedAt ? (
        <p className="type-body-sm text-success-ink" data-testid="video-saved">
          {t("saved", {
            when: formatDateTimeIst(v.verifiedAt, locale),
            by: v.verifiedBy ?? "-",
          })}
        </p>
      ) : null}
      <form onSubmit={submit} className="flex flex-col gap-4" noValidate>
        <Field label={t("notes")} hint={t("notesHint", { min: MIN_NOTES })} required>
          {(p) => (
            <Textarea
              {...p}
              value={notes}
              maxLength={2000}
              onChange={(e) => setNotes(e.target.value)}
            />
          )}
        </Field>
        {error ? <ErrorNotice>{error}</ErrorNotice> : null}
        <Button
          type="submit"
          variant="primary-light"
          className="self-start"
          loading={busy}
          loadingLabel={t("saving")}
          disabled={!valid}
        >
          {v.verifiedAt ? t("update") : t("save")}
        </Button>
      </form>
    </StepShell>
  );
}

const LINKED_VARIANT: Record<
  LinkedAccountStatus,
  "success" | "warning" | "error" | "neutral"
> = {
  activated: "success",
  created: "warning",
  under_review: "warning",
  needs_clarification: "warning",
  rejected: "error",
  suspended: "error",
  not_started: "neutral",
};

function LinkedForm({
  resume,
  busy,
  error,
  onSubmit,
}: {
  resume: boolean;
  busy: boolean;
  error: string | null;
  onSubmit: (d: LinkedDraft) => void;
}) {
  const t = useTranslations("adminTemples.onboarding.linked.form");
  const [d, setD] = useState<LinkedDraft>(emptyLinkedDraft);
  const [shown, setShown] = useState(false);
  const problems = linkedProblems(d);
  const set = (patch: Partial<LinkedDraft>) => setD((p) => ({ ...p, ...patch }));
  const err = (k: (typeof problems)[number]) =>
    shown && problems.includes(k) ? t(`problem.${k}`) : undefined;

  return (
    <form
      noValidate
      className="grid gap-4 sm:grid-cols-2"
      data-testid="linked-form"
      onSubmit={(e) => {
        e.preventDefault();
        setShown(true);
        if (problems.length === 0) onSubmit(d);
      }}
    >
      <p className="type-body-sm text-ctx-muted sm:col-span-2">
        {resume ? t("resumeHint") : t("hint")}
      </p>
      <Field label={t("email")} error={err("email")} required>
        {(p) => (
          <Input
            {...p}
            type="email"
            value={d.email}
            onChange={(e) => set({ email: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("phone")} hint={t("phoneHint")} error={err("phone")} required>
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            value={d.phone}
            onChange={(e) => set({ phone: e.target.value.replace(/\D/g, "") })}
          />
        )}
      </Field>
      <Field label={t("contactName")} error={err("contactName")} required>
        {(p) => (
          <Input
            {...p}
            value={d.contactName}
            onChange={(e) => set({ contactName: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("businessType")} required>
        {(p) => (
          <Select
            {...p}
            value={d.businessType}
            onChange={(e) => set({ businessType: e.target.value })}
          >
            {BUSINESS_TYPES.map((b) => (
              <option key={b} value={b}>
                {t(`businessTypes.${b}`)}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field
        label={t("category")}
        hint={t("categoryHint")}
        error={err("category")}
        required
      >
        {(p) => (
          <Input
            {...p}
            value={d.category}
            onChange={(e) => set({ category: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("subcategory")} error={err("subcategory")} required>
        {(p) => (
          <Input
            {...p}
            value={d.subcategory}
            onChange={(e) => set({ subcategory: e.target.value })}
          />
        )}
      </Field>
      <Field
        label={t("street1")}
        error={err("street1")}
        className="sm:col-span-2"
        required
      >
        {(p) => (
          <Input
            {...p}
            value={d.street1}
            maxLength={100}
            onChange={(e) => set({ street1: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("street2")} className="sm:col-span-2">
        {(p) => (
          <Input
            {...p}
            value={d.street2}
            maxLength={100}
            onChange={(e) => set({ street2: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("city")} error={err("city")} required>
        {(p) => (
          <Input
            {...p}
            value={d.city}
            maxLength={100}
            onChange={(e) => set({ city: e.target.value })}
          />
        )}
      </Field>
      <Field label={t("state")} error={err("state")} required>
        {(p) => (
          <Select {...p} value={d.state} onChange={(e) => set({ state: e.target.value })}>
            <option value="">{t("chooseState")}</option>
            {INDIA_STATES.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label={t("postalCode")} error={err("postalCode")} required>
        {(p) => (
          <Input
            {...p}
            inputMode="numeric"
            maxLength={6}
            value={d.postalCode}
            onChange={(e) => set({ postalCode: e.target.value.replace(/\D/g, "") })}
          />
        )}
      </Field>
      <Field label={t("pan")} hint={t("optional")} error={err("pan")}>
        {(p) => (
          <Input
            {...p}
            autoCapitalize="characters"
            maxLength={10}
            value={d.pan}
            onChange={(e) => set({ pan: e.target.value.toUpperCase() })}
          />
        )}
      </Field>
      <Field label={t("gst")} hint={t("optional")} error={err("gst")}>
        {(p) => (
          <Input
            {...p}
            autoCapitalize="characters"
            maxLength={15}
            value={d.gst}
            onChange={(e) => set({ gst: e.target.value.toUpperCase() })}
          />
        )}
      </Field>
      <fieldset className="grid gap-4 sm:col-span-2 sm:grid-cols-3">
        <legend className="mb-1 type-label text-ctx-heading">{t("stakeholder")}</legend>
        <p className="type-body-sm text-ctx-muted sm:col-span-3">
          {t("stakeholderHint")}
        </p>
        <Field label={t("stakeholderName")} error={err("stakeholder")}>
          {(p) => (
            <Input
              {...p}
              value={d.stakeholderName}
              onChange={(e) => set({ stakeholderName: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("stakeholderEmail")}>
          {(p) => (
            <Input
              {...p}
              type="email"
              value={d.stakeholderEmail}
              onChange={(e) => set({ stakeholderEmail: e.target.value })}
            />
          )}
        </Field>
        <Field label={t("stakeholderOwnership")} error={err("ownership")}>
          {(p) => (
            <Input
              {...p}
              inputMode="decimal"
              value={d.stakeholderOwnership}
              onChange={(e) => set({ stakeholderOwnership: e.target.value })}
            />
          )}
        </Field>
      </fieldset>
      <div className="flex flex-col gap-3 sm:col-span-2">
        {error ? <ErrorNotice>{error}</ErrorNotice> : null}
        <Button
          type="submit"
          variant="primary-light"
          className="self-start"
          loading={busy}
          loadingLabel={t("sending")}
        >
          {resume ? t("resume") : t("create")}
        </Button>
      </div>
    </form>
  );
}

function LinkedStep({
  temple,
  api,
  onUpdate,
}: {
  temple: AdminTempleDetail;
  api: Api;
  onUpdate: Update;
}) {
  const t = useTranslations("adminTemples.onboarding.linked");
  const tl = useTranslations("adminTemples.linked");
  const locale = useLocale();
  const create = useApiAction();
  const refresh = useApiAction();
  const account = temple.onboarding.linkedAccount;
  const exists = account.status !== "not_started";
  // A half-done creation (no product, or the settlement bank not sent yet) is finished by calling create again.
  const incomplete =
    exists && (!account.providerProductId || account.settlementSubmitted === false);
  const o = temple.onboarding;
  const ready =
    o.steps.trust_document &&
    o.steps.bank_verified &&
    temple.legalName.trim().length >= 4;

  function apply(next: LinkedAccount) {
    onUpdate(
      withOnboarding(temple, {
        ...temple.onboarding,
        linkedAccount: next,
        steps: {
          ...temple.onboarding.steps,
          linked_account: next.status === "activated",
        },
      }),
    );
  }

  return (
    <StepShell
      n={4}
      title={t("title")}
      done={o.steps.linked_account}
      testId="step-linked"
    >
      <p className="type-body-sm text-ctx-muted">{t("hint")}</p>
      <div className="flex flex-wrap items-center gap-3">
        <Badge variant={LINKED_VARIANT[account.status]}>{tl(account.status)}</Badge>
        {account.lastSyncedAt ? (
          <span className="type-body-sm text-ctx-muted">
            {t("synced", { when: formatDateTimeIst(account.lastSyncedAt, locale) })}
          </span>
        ) : null}
      </div>
      {account.statusDetail ? (
        <p
          className="type-body-sm [overflow-wrap:anywhere] text-ctx-body"
          data-testid="linked-detail"
        >
          {account.statusDetail}
        </p>
      ) : null}
      {incomplete ? (
        <p className="type-body-sm text-warning-ink" data-testid="linked-incomplete">
          {t("incomplete")}
        </p>
      ) : null}
      {refresh.error ? <ErrorNotice>{refresh.error}</ErrorNotice> : null}
      {exists ? (
        <Button
          variant="secondary-light"
          className="self-start"
          loading={refresh.busy}
          loadingLabel={t("refreshing")}
          onClick={async () => {
            const r = await refresh.run(() =>
              api.temples.refreshLinkedAccount(temple.id),
            );
            if (r.ok) apply(r.value);
          }}
        >
          {t("refresh")}
        </Button>
      ) : null}
      {!exists || incomplete ? (
        ready ? (
          <LinkedForm
            resume={incomplete}
            busy={create.busy}
            error={create.error}
            onSubmit={async (draft) => {
              const r = await create.run(() =>
                api.temples.createLinkedAccount(temple.id, toLinkedInput(draft)),
              );
              if (r.ok) apply(r.value);
            }}
          />
        ) : (
          <p className="type-body-sm text-ctx-muted">{t("needPrior")}</p>
        )
      ) : null}
    </StepShell>
  );
}

function ActivationCard({
  temple,
  api,
  onUpdate,
}: {
  temple: AdminTempleDetail;
  api: Api;
  onUpdate: Update;
}) {
  const t = useTranslations("adminTemples.onboarding.activation");
  const steps = useTranslations("adminTemples.onboarding.steps");
  const activate = useApiAction();
  const suspend = useApiAction();
  const [confirm, setConfirm] = useState(false);
  const [missing, setMissing] = useState<string[]>([]);
  const [suspending, setSuspending] = useState(false);
  const [reason, setReason] = useState("");
  const [notice, setNotice] = useState<string | null>(null);
  const localMissing = temple.onboarding.missing;

  async function doActivate() {
    setMissing([]);
    setNotice(null);
    const r = await activate.run(() => api.temples.activate(temple.id));
    if (r.ok) {
      onUpdate(r.value);
      setConfirm(false);
      setNotice(t("activated"));
    } else if (
      r.error instanceof IdentityApiError &&
      r.error.code === "TEMPLE_NOT_READY"
    ) {
      setMissing(missingStepsFromDetails(r.error.details));
    }
  }

  async function doSuspend() {
    const r = await suspend.run(() => api.temples.suspend(temple.id, reason.trim()));
    if (r.ok) {
      onUpdate(r.value);
      setSuspending(false);
      setReason("");
      setNotice(t("suspended"));
    }
  }

  const status = temple.status;
  return (
    <Card className="flex flex-col gap-4" data-testid="step-activation">
      <h3 className="type-h3 text-ctx-heading">{t("title")}</h3>
      <p className="type-body-sm text-ctx-muted">{t("hint")}</p>
      <SuccessNotice message={notice} />
      {missing.length > 0 ? (
        <div
          role="alert"
          data-testid="not-ready"
          className="rounded-lg border border-warning/40 bg-warning/10 p-4 type-body-sm text-warning-ink"
        >
          <p className="type-label">{t("notReady")}</p>
          <ul className="mt-2 list-disc pl-5">
            {missing.map((m) => (
              <li key={m}>{isMissingKey(m) ? steps(m) : m}</li>
            ))}
          </ul>
        </div>
      ) : null}
      {status !== "active" ? (
        <>
          {localMissing.length > 0 ? (
            <p className="type-body-sm text-ctx-muted" data-testid="local-missing">
              {t("stillOpen", { steps: localMissing.map((k) => steps(k)).join(", ") })}
            </p>
          ) : null}
          <label className="flex min-h-11 items-start gap-3 type-body text-ctx-heading">
            <input
              type="checkbox"
              checked={confirm}
              onChange={(e) => setConfirm(e.target.checked)}
              className="mt-1 size-5 accent-gold"
            />
            <span>{t("confirm")}</span>
          </label>
          {activate.error && missing.length === 0 ? (
            <ErrorNotice>{activate.error}</ErrorNotice>
          ) : null}
          <Button
            variant="primary-light"
            className="self-start"
            disabled={!confirm}
            loading={activate.busy}
            loadingLabel={t("activating")}
            onClick={() => void doActivate()}
          >
            {status === "suspended" ? t("reactivate") : t("activate")}
          </Button>
        </>
      ) : (
        <p className="type-body-sm text-success-ink">{t("isActive")}</p>
      )}
      {status === "active" ? (
        suspending ? (
          <div className="flex flex-col gap-3">
            <Field label={t("reason")} required>
              {(p) => (
                <Textarea
                  {...p}
                  value={reason}
                  maxLength={500}
                  onChange={(e) => setReason(e.target.value)}
                />
              )}
            </Field>
            {suspend.error ? <ErrorNotice>{suspend.error}</ErrorNotice> : null}
            <div className="flex flex-col gap-3 sm:flex-row">
              <Button
                variant="primary-light"
                disabled={reason.trim() === ""}
                loading={suspend.busy}
                loadingLabel={t("suspending")}
                onClick={() => void doSuspend()}
              >
                {t("confirmSuspend")}
              </Button>
              <Button variant="secondary-light" onClick={() => setSuspending(false)}>
                {t("cancel")}
              </Button>
            </div>
          </div>
        ) : (
          <Button
            variant="secondary-light"
            className="self-start"
            onClick={() => setSuspending(true)}
          >
            {t("suspend")}
          </Button>
        )
      ) : null}
    </Card>
  );
}

/**
 * The onboarding wizard for one temple (`temples.manage`): trust document (the file is the request body), bank
 * details (the number is write-only: only the last four digits are ever shown), the attestation that the holder
 * matches the trust, the video verification, the Razorpay linked account (a form of the details Route needs;
 * calling it again resumes a half-done creation), then activation, which the API refuses (409 TEMPLE_NOT_READY)
 * while a step is open, naming the steps.
 */
export function TempleOnboarding({
  temple,
  onUpdate,
  api = defaultApi,
}: {
  temple: AdminTempleDetail;
  onUpdate: Update;
  api?: Api;
}) {
  const t = useTranslations("adminTemples.onboarding");
  return (
    <section aria-labelledby="onboarding-heading" className="flex flex-col gap-4">
      <div>
        <h2 id="onboarding-heading" className="type-h2 text-ctx-heading">
          {t("title")}
        </h2>
        <p className="mt-2 max-w-2xl type-body text-ctx-body">{t("lead")}</p>
      </div>
      <ol className="flex max-w-3xl flex-col gap-4">
        <DocumentStep temple={temple} api={api} onUpdate={onUpdate} />
        <BankStep temple={temple} api={api} onUpdate={onUpdate} />
        <VideoStep temple={temple} api={api} onUpdate={onUpdate} />
        <LinkedStep temple={temple} api={api} onUpdate={onUpdate} />
      </ol>
      <div className="max-w-3xl">
        <ActivationCard temple={temple} api={api} onUpdate={onUpdate} />
      </div>
    </section>
  );
}

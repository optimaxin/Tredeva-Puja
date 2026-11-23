"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { ErrorNotice } from "@/components/account/feedback";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import {
  adminHiringApi,
  type AdminHiringApi,
  type CreatedAccount,
} from "@/lib/api/admin-hiring";
import { EMAIL_PATTERN } from "@/lib/hiring/application";
import { CredentialsCard } from "./credentials-card";

export const MIN_PASSWORD = 10;
export const MAX_PASSWORD = 64;

export interface CreateAccountSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  applicationId: string;
  applicantName: string | null;
  /** Masked email from the application (a hint only: the real address is not sent to the browser). */
  maskedEmail: string | null;
  /** Called once the account exists, so the page can refresh its status. */
  onCreated: () => void;
  api?: Pick<AdminHiringApi, "createAccount">;
}

/** Create the pandit's login. The temporary password appears once, here, and is dropped on close. */
export function CreateAccountSheet({
  open,
  onOpenChange,
  api = adminHiringApi,
  ...rest
}: CreateAccountSheetProps) {
  const t = useTranslations("admin.createAccount");
  const [result, setResult] = useState<CreatedAccount | null>(null);

  // While the password is on screen only the explicit "I have saved these" button closes it.
  const locked = result !== null;
  const handleOpenChange = (next: boolean) => {
    if (!next && locked) return;
    onOpenChange(next);
  };

  return (
    <Sheet open={open} onOpenChange={handleOpenChange}>
      <SheetContent
        className="overflow-y-auto sm:max-w-lg"
        closeLabel={t("close")}
        showCloseButton={!locked}
        onInteractOutside={(e) => locked && e.preventDefault()}
        onEscapeKeyDown={(e) => locked && e.preventDefault()}
      >
        <Body
          {...rest}
          api={api}
          result={result}
          setResult={setResult}
          onDone={() => {
            setResult(null);
            onOpenChange(false);
          }}
          onCancel={() => onOpenChange(false)}
        />
      </SheetContent>
    </Sheet>
  );
}

function Body({
  api,
  applicationId,
  applicantName,
  maskedEmail,
  onCreated,
  result,
  setResult,
  onDone,
  onCancel,
}: Omit<CreateAccountSheetProps, "open" | "onOpenChange" | "api"> & {
  api: Pick<AdminHiringApi, "createAccount">;
  result: CreatedAccount | null;
  setResult: (r: CreatedAccount | null) => void;
  onDone: () => void;
  onCancel: () => void;
}) {
  const t = useTranslations("admin.createAccount");
  const locale = useLocale();
  const [email, setEmail] = useState("");
  const [generate, setGenerate] = useState(true);
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const { busy, error, run } = useApiAction();

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found: typeof errors = {};
    if (!EMAIL_PATTERN.test(email.trim())) found.email = t("errors.email");
    if (!generate && (password.length < MIN_PASSWORD || password.length > MAX_PASSWORD)) {
      found.password = t("errors.password", { min: MIN_PASSWORD, max: MAX_PASSWORD });
    }
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    const r = await run(() =>
      api.createAccount(applicationId, {
        loginEmail: email.trim(),
        ...(generate ? {} : { temporaryPassword: password }),
      }),
    );
    if (r.ok) {
      setPassword("");
      setResult(r.value);
      onCreated();
    }
  }

  if (result) {
    return (
      <div className="flex flex-col gap-4 p-4">
        <SheetHeader className="p-0 pr-10">
          <SheetTitle>{t("doneTitle")}</SheetTitle>
          <SheetDescription>{t("doneBody")}</SheetDescription>
        </SheetHeader>
        <CredentialsCard
          name={applicantName}
          loginEmail={result.loginEmail}
          temporaryPassword={result.temporaryPassword}
          loginUrl={result.loginUrl}
          defaultLocale={locale === "hi" ? "hi" : "en"}
        />
        <Button type="button" onClick={onDone}>
          {t("saved")}
        </Button>
      </div>
    );
  }

  return (
    <form noValidate onSubmit={submit} className="flex flex-col gap-5 p-4">
      <SheetHeader className="p-0 pr-10">
        <SheetTitle>{t("title")}</SheetTitle>
        <SheetDescription>{t("body", { name: applicantName ?? "—" })}</SheetDescription>
      </SheetHeader>
      <Field
        label={t("loginEmail")}
        required
        error={errors.email}
        hint={
          maskedEmail
            ? t("loginEmailHintMasked", { email: maskedEmail })
            : t("loginEmailHint")
        }
      >
        {(f) => (
          <Input
            {...f}
            type="email"
            inputMode="email"
            autoComplete="off"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        )}
      </Field>
      <label className="flex items-start gap-3">
        <input
          type="checkbox"
          className="mt-1 size-5 shrink-0 accent-[var(--gold,#c9a227)]"
          checked={generate}
          onChange={(e) => setGenerate(e.target.checked)}
        />
        <span className="type-body-sm text-ctx-body">{t("generate")}</span>
      </label>
      {!generate ? (
        <Field
          label={t("password")}
          required
          error={errors.password}
          hint={t("passwordHint", { min: MIN_PASSWORD, max: MAX_PASSWORD })}
        >
          {(f) => (
            <Input
              {...f}
              type="text"
              autoComplete="off"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          )}
        </Field>
      ) : null}
      {error ? <ErrorNotice>{error}</ErrorNotice> : null}
      <div className="flex flex-wrap gap-3">
        <Button type="submit" disabled={busy}>
          {busy ? t("creating") : t("create")}
        </Button>
        <Button type="button" variant="ghost" onClick={onCancel} disabled={busy}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}

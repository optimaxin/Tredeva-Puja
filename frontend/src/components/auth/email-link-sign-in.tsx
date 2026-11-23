"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { mapAuthError } from "@/lib/firebase/auth-errors";
import { sendEmailSignInLink } from "@/lib/firebase/sign-in";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface EmailLinkSignInProps {
  /** Locale-free path the link should return to (already validated). */
  next: string;
  /**
   * Set when the user opened an email link on a device that has no stored email: they must
   * retype it, and submitting completes the sign-in.
   */
  confirmMode?: boolean;
  onSignIn: (complete: () => Promise<void>) => Promise<void>;
  /** Completes sign-in with the typed email (confirmMode only). */
  completeWith?: (email: string) => Promise<void>;
}

/** Email-link fallback: a collapsed disclosure that sends a sign-in link. */
export function EmailLinkSignIn({
  next,
  confirmMode = false,
  onSignIn,
  completeWith,
}: EmailLinkSignInProps) {
  const t = useTranslations("auth");
  const locale = useLocale();
  const [open, setOpen] = useState(confirmMode);
  const [email, setEmail] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const value = email.trim();
    if (!EMAIL_PATTERN.test(value)) {
      setFieldError(t("errors.emailInvalid"));
      return;
    }
    setFieldError(null);
    setError(null);
    setBusy(true);
    try {
      if (confirmMode && completeWith) {
        await onSignIn(() => completeWith(value));
      } else {
        const continueUrl = new URL(
          `/${locale}/sign-in?next=${encodeURIComponent(next)}`,
          window.location.origin,
        ).toString();
        await sendEmailSignInLink(value, continueUrl);
        setSentTo(value);
      }
    } catch (cause) {
      setError(t(`errors.${mapAuthError(cause)}`));
    } finally {
      setBusy(false);
    }
  }

  if (!open) {
    return (
      <Button
        type="button"
        variant="link"
        aria-expanded={false}
        aria-controls="email-link-panel"
        onClick={() => setOpen(true)}
        className="self-center"
      >
        {t("signInPage.email.toggle")}
      </Button>
    );
  }

  return (
    <div id="email-link-panel" className="flex flex-col gap-4">
      {confirmMode ? (
        <>
          <h2 className="type-h3 text-ctx-heading">
            {t("signInPage.email.confirmTitle")}
          </h2>
          <p className="type-body-sm text-ctx-body">
            {t("signInPage.email.confirmBody")}
          </p>
        </>
      ) : null}
      {sentTo ? (
        <p role="status" className="type-body text-ctx-body">
          {t("signInPage.email.sent", { email: sentTo })}
        </p>
      ) : (
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
          <Field
            label={t("signInPage.email.label")}
            hint={confirmMode ? undefined : t("signInPage.email.hint")}
            error={fieldError ?? undefined}
            required
          >
            {(p) => (
              <Input
                {...p}
                type="email"
                name="email"
                inputMode="email"
                autoComplete="email"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  setFieldError(null);
                }}
              />
            )}
          </Field>
          {error ? (
            <p role="alert" className="type-body-sm text-ctx-error">
              {error}
            </p>
          ) : null}
          <Button
            type="submit"
            variant="secondary"
            size="lg"
            loading={busy}
            loadingLabel={t("signInPage.email.sending")}
          >
            {confirmMode ? t("signInPage.email.confirm") : t("signInPage.email.send")}
          </Button>
        </form>
      )}
    </div>
  );
}

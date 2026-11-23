"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { mapAuthError } from "@/lib/firebase/auth-errors";
import { signInWithEmailPassword } from "@/lib/firebase/sign-in";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface EmailPasswordSignInProps {
  onSignIn: (complete: () => Promise<void>) => Promise<void>;
}

/**
 * Email + password: for accounts we create for pandits and staff (no public sign-up). A
 * collapsed disclosure, like the email-link fallback.
 */
export function EmailPasswordSignIn({ onSignIn }: EmailPasswordSignInProps) {
  const t = useTranslations("auth");
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    const found: typeof errors = {};
    if (!EMAIL_PATTERN.test(email.trim())) found.email = t("errors.emailInvalid");
    if (!password) found.password = t("signInPage.password.required");
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setError(null);
    setBusy(true);
    try {
      await onSignIn(() => signInWithEmailPassword(email.trim(), password));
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
        aria-controls="email-password-panel"
        onClick={() => setOpen(true)}
        className="self-center"
      >
        {t("signInPage.password.toggle")}
      </Button>
    );
  }

  return (
    <div id="email-password-panel" className="flex flex-col gap-4">
      <h2 className="type-h3 text-ctx-heading">{t("signInPage.password.title")}</h2>
      <p className="type-body-sm text-ctx-body">{t("signInPage.password.hint")}</p>
      <form onSubmit={onSubmit} noValidate className="flex flex-col gap-5">
        <Field label={t("signInPage.email.label")} error={errors.email} required>
          {(p) => (
            <Input
              {...p}
              type="email"
              name="email"
              inputMode="email"
              autoComplete="username"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          )}
        </Field>
        <Field label={t("signInPage.password.label")} error={errors.password} required>
          {(p) => (
            <Input
              {...p}
              type="password"
              name="password"
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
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
          loadingLabel={t("signInPage.working")}
        >
          {t("signInPage.password.submit")}
        </Button>
      </form>
    </div>
  );
}

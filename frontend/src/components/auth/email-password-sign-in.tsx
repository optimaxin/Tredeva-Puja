"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { useIdentityErrorMessage } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { mapAuthError } from "@/lib/firebase/auth-errors";
import { isIdentityApiError } from "@/lib/api/identity";

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export interface EmailPasswordFormProps {
  /**
   * Signs the user in with the given credentials and finishes the session. Throws on failure:
   * a Firebase error (wrong password, too many attempts) or an API error from /auth/session.
   */
  onSubmit: (email: string, password: string) => Promise<void>;
}

/**
 * Email + password LOGIN form, used only on the pandit login page (/pandit/sign-in). There is
 * no sign-up here or anywhere else: accounts are created by an admin from a hiring application.
 * A wrong password and an unknown email show the same message on purpose.
 */
export function EmailPasswordForm({ onSubmit }: EmailPasswordFormProps) {
  const t = useTranslations("auth");
  const describe = useIdentityErrorMessage();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [errors, setErrors] = useState<{ email?: string; password?: string }>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const found: typeof errors = {};
    if (!EMAIL_PATTERN.test(email.trim())) found.email = t("errors.emailInvalid");
    if (!password) found.password = t("signInPage.password.required");
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setError(null);
    setBusy(true);
    try {
      await onSubmit(email.trim(), password);
    } catch (cause) {
      setError(
        isIdentityApiError(cause) ? describe(cause) : t(`errors.${mapAuthError(cause)}`),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={submit} noValidate className="flex flex-col gap-5">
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
        size="lg"
        loading={busy}
        loadingLabel={t("signInPage.working")}
      >
        {t("signInPage.password.submit")}
      </Button>
    </form>
  );
}

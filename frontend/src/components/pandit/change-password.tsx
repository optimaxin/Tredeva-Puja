"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import { useRouter } from "@/i18n/navigation";
import { identityApi } from "@/lib/api/identity";
import { mapAuthError } from "@/lib/firebase/auth-errors";
import { changePassword } from "@/lib/firebase/sign-in";
import { validatePasswordChange, type PasswordChangeErrors } from "@/lib/pandit/password";
import { useSession } from "@/lib/session";
import { PanditShell } from "./pandit-shell";

/**
 * /pandit/change-password: the first thing a pandit does after signing in with the temporary
 * password. Two steps that can fail separately: Firebase changes the password, then the API
 * clears the "must change password" flag (retryable on its own, so a network blip after the
 * change never makes the pandit change the password twice).
 */
export function ChangePassword() {
  const t = useTranslations("pandit.password");
  const auth = useTranslations("auth");
  const describe = useIdentityErrorMessage();
  const router = useRouter();
  const { me, setMe } = useSession();
  const forced = me?.mustChangePassword ?? false;

  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<PasswordChangeErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // True once Firebase has the new password; only the API step is left.
  const [passwordUpdated, setPasswordUpdated] = useState(false);

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      setMe(await identityApi.markPasswordChanged());
      router.replace("/pandit");
    } catch (cause) {
      setError(describe(cause));
    } finally {
      setBusy(false);
    }
  }

  async function onSubmit(event: FormEvent) {
    event.preventDefault();
    if (passwordUpdated) return finish();
    const found = validatePasswordChange({ current, next, confirm });
    setErrors(found);
    if (Object.keys(found).length > 0) return;
    setBusy(true);
    setError(null);
    try {
      await changePassword(current, next);
      setPasswordUpdated(true);
      setCurrent("");
      setNext("");
      setConfirm("");
    } catch (cause) {
      setError(auth(`errors.${mapAuthError(cause)}`));
      setBusy(false);
      return;
    }
    await finish();
  }

  return (
    <PanditShell title={t("title")} lead={forced ? t("forcedLead") : t("lead")}>
      <Card className="flex flex-col gap-5">
        {passwordUpdated ? (
          <>
            <p role="status" className="type-body text-ctx-body">
              {t("updatedFinishing")}
            </p>
            {error ? <ErrorNotice>{error}</ErrorNotice> : null}
            <div>
              <Button type="button" disabled={busy} onClick={() => void finish()}>
                {busy ? t("saving") : t("retryFinish")}
              </Button>
            </div>
          </>
        ) : (
          <form noValidate onSubmit={onSubmit} className="flex flex-col gap-5">
            <Field
              label={t("current")}
              required
              error={errors.current ? t(`errors.${errors.current}`) : undefined}
              hint={forced ? t("currentHint") : undefined}
            >
              {(f) => (
                <Input
                  {...f}
                  type="password"
                  autoComplete="current-password"
                  value={current}
                  onChange={(e) => setCurrent(e.target.value)}
                />
              )}
            </Field>
            <Field
              label={t("new")}
              required
              error={errors.next ? t(`errors.${errors.next}`) : undefined}
              hint={t("newHint")}
            >
              {(f) => (
                <Input
                  {...f}
                  type="password"
                  autoComplete="new-password"
                  value={next}
                  onChange={(e) => setNext(e.target.value)}
                />
              )}
            </Field>
            <Field
              label={t("confirm")}
              required
              error={errors.confirm ? t(`errors.${errors.confirm}`) : undefined}
            >
              {(f) => (
                <Input
                  {...f}
                  type="password"
                  autoComplete="new-password"
                  value={confirm}
                  onChange={(e) => setConfirm(e.target.value)}
                />
              )}
            </Field>
            {error ? <ErrorNotice>{error}</ErrorNotice> : null}
            <div>
              <Button type="submit" disabled={busy}>
                {busy ? t("saving") : t("submit")}
              </Button>
            </div>
          </form>
        )}
      </Card>
    </PanditShell>
  );
}

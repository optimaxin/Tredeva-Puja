"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import {
  ErrorNotice,
  SuccessNotice,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import { useRouter } from "@/i18n/navigation";
import { identityApi } from "@/lib/api/identity";
import { mapAuthError } from "@/lib/firebase/auth-errors";
import { changePassword } from "@/lib/firebase/sign-in";
import { validatePasswordChange, type PasswordChangeErrors } from "@/lib/pandit/password";
import { useSession } from "@/lib/session";
import { TempleShell } from "./temple-shell";

/**
 * The password form of the temple portal: forced after signing in with the issued temporary
 * password (then it goes to the dashboard), and the same form on the account page afterwards.
 * Two steps that can fail separately: Firebase changes the password, then the API clears the
 * "must change password" flag (retryable alone, so a network blip never means changing it twice).
 */
export function PasswordForm({ onDone }: { onDone?: () => void }) {
  const t = useTranslations("templePortal.password");
  const auth = useTranslations("auth");
  const describe = useIdentityErrorMessage();
  const { me, setMe } = useSession();
  const forced = me?.mustChangePassword ?? false;

  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [errors, setErrors] = useState<PasswordChangeErrors>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [passwordUpdated, setPasswordUpdated] = useState(false);
  const [done, setDone] = useState(false);

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      // Only needed while the flag is set; a voluntary change has nothing to clear.
      if (forced) setMe(await identityApi.markPasswordChanged());
      setDone(true);
      setPasswordUpdated(false);
      onDone?.();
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
    setDone(false);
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
    <Card className="flex max-w-xl flex-col gap-5">
      <SuccessNotice message={done ? t("changed") : null} />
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
  );
}

/** /temple-portal/change-password: the forced first step after signing in with a temporary password. */
export function TempleChangePassword() {
  const t = useTranslations("templePortal.password");
  const router = useRouter();
  const { me } = useSession();
  const forced = me?.mustChangePassword ?? false;
  return (
    <TempleShell
      title={t("title")}
      lead={forced ? t("forcedLead") : t("lead")}
      wide={false}
    >
      <PasswordForm onDone={() => router.replace("/temple-portal")} />
    </TempleShell>
  );
}

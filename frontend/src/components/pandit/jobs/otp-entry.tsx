"use client";

import { LockIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useState, type FormEvent } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { useNow } from "@/components/bookings/use-now";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import {
  attemptsLeftFromError,
  retryAfterFromError,
  type JobDetail,
} from "@/lib/api/pandit-jobs";
import { errorCode } from "@/lib/api/bookings";
import { formatCountdown, isCompleteOtp, otpDigits, OTP_LENGTH } from "@/lib/pandit/jobs";

/**
 * Door OTP entry (4 digits). Shows the tries that are left after a wrong code, and a live
 * countdown while the booking is locked (5 wrong tries lock it for 15 minutes; the lock is kept
 * by the server, so a reload never resets it). `onSubmit` must throw the API error on failure.
 */
export function OtpEntry({
  otp,
  onSubmit,
}: {
  otp: JobDetail["otp"];
  onSubmit: (code: string) => Promise<unknown>;
}) {
  const t = useTranslations("jobs.otp");
  const describe = useIdentityErrorMessage();
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [attemptsLeft, setAttemptsLeft] = useState<number | null>(
    otp?.attemptsLeft ?? null,
  );
  const [lockedUntil, setLockedUntil] = useState<number | null>(null);
  const now = useNow(lockedUntil !== null, 1000);

  const serverLocked = otp?.locked === true;
  const secondsLeft =
    lockedUntil === null
      ? 0
      : Math.max(0, Math.ceil((lockedUntil - now.getTime()) / 1000));
  const locked = secondsLeft > 0 || (serverLocked && lockedUntil === null);

  // The booking changed under us (a refresh, an admin OTP reset): take the server's numbers.
  useEffect(() => {
    const id = setTimeout(() => {
      if (otp && !otp.locked) {
        setAttemptsLeft(otp.attemptsLeft);
        setLockedUntil(null);
      }
    }, 0);
    return () => clearTimeout(id);
  }, [otp]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!isCompleteOtp(code) || busy || locked) return;
    setBusy(true);
    setError(null);
    try {
      await onSubmit(code);
      setCode("");
    } catch (e) {
      setError(e);
      const left = attemptsLeftFromError(e);
      if (left !== null) setAttemptsLeft(left);
      const retry = retryAfterFromError(e);
      if (retry !== null) setLockedUntil(Date.now() + retry * 1000);
      if (errorCode(e) === "OTP_INVALID") setCode("");
    } finally {
      setBusy(false);
    }
  }

  const code_ = errorCode(error);
  return (
    <form
      onSubmit={submit}
      className="flex flex-col gap-4"
      data-testid="otp-entry"
      noValidate
    >
      <p className="type-body text-ctx-body">{t("hint")}</p>
      <Field label={t("label")} hint={t("fieldHint", { length: OTP_LENGTH })}>
        {(p) => (
          <Input
            {...p}
            mono
            value={code}
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="[0-9]*"
            maxLength={OTP_LENGTH}
            disabled={locked || busy}
            onChange={(e) => setCode(otpDigits(e.target.value))}
          />
        )}
      </Field>
      <div role="status" aria-live="polite" className="flex flex-col gap-2">
        {locked ? (
          <p
            className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/10 p-3 type-body-sm text-warning-ink"
            data-testid="otp-locked"
          >
            <LockIcon aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
            {lockedUntil !== null
              ? t("locked", { time: formatCountdown(secondsLeft) })
              : t("lockedUnknown")}
          </p>
        ) : attemptsLeft !== null ? (
          <p className="type-body-sm text-ctx-muted" data-testid="otp-attempts">
            {t("attemptsLeft", { count: attemptsLeft })}
          </p>
        ) : null}
      </div>
      {error && code_ !== "OTP_LOCKED" ? (
        <ErrorNotice>
          {code_ === "OTP_INVALID" ? t("invalid") : describe(error)}
        </ErrorNotice>
      ) : null}
      <Button
        type="submit"
        variant="primary-light"
        className="self-start"
        loading={busy}
        loadingLabel={t("checking")}
        disabled={!isCompleteOtp(code) || locked}
      >
        {t("submit")}
      </Button>
    </form>
  );
}

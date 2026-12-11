"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input } from "@/components/ui/field";
import type { Me } from "@/lib/api/identity";
import { maskPhone, normalizePhone } from "@/lib/auth/phone";
import { mapAuthError, PhoneOwnedError } from "@/lib/firebase/auth-errors";
import { startPhoneLink, type PhoneChallenge } from "@/lib/firebase/sign-in";
import { useSession } from "@/lib/session";
import { useCountdown } from "./use-countdown";

/** Seconds before "Resend code" becomes available (same as phone sign-in). */
const RESEND_SECONDS = 30;

export interface PhoneVerificationProps {
  /** Called once the phone is linked AND the API has recorded it (`me.phoneVerified` is true). */
  onVerified: (me: Me) => void;
  /** Shows a Cancel button when given (e.g. to hide the card again). */
  onCancel?: () => void;
  /** Replaces the default heading. */
  heading?: string;
  /** Replaces the default explanation under the heading. */
  description?: string;
  /** Heading level. Default h2. */
  headingAs?: "h1" | "h2" | "h3";
  /** Card surface: "dark" on dark sections (the booking gate), "plain"/"cream" on light ones. */
  variant?: "dark" | "plain" | "cream";
}

/**
 * Verifies the phone number of the user who is ALREADY signed in (Google, email link, ...):
 * number step, then SMS code step. The phone is linked to the Firebase account
 * (startPhoneLink), then POST /me/phone/verify records it (session.verifyPhone). The browser
 * never claims "verified": only the API sets that, from the refreshed ID token.
 */
export function PhoneVerification({
  onVerified,
  onCancel,
  heading,
  description,
  headingAs: Heading = "h2",
  variant = "plain",
}: PhoneVerificationProps) {
  const t = useTranslations("auth");
  const tp = useTranslations("auth.signInPage.phone");
  const describe = useIdentityErrorMessage();
  const locale = useLocale();
  const { verifyPhone, mergePhoneAccount } = useSession();
  const headingId = useId();

  const [step, setStep] = useState<"phone" | "code">("phone");
  // True once Firebase accepted the code but the API has not recorded the phone yet.
  const [linked, setLinked] = useState(false);
  const [phone, setPhone] = useState("");
  const [e164, setE164] = useState("");
  const [code, setCode] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"send" | "verify" | "save" | null>(null);
  const { remaining, start } = useCountdown();
  const captcha = useRef<HTMLDivElement>(null);
  const challenge = useRef<PhoneChallenge | null>(null);
  const phoneInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);
  const retryButton = useRef<HTMLButtonElement>(null);

  // Release the reCAPTCHA widget when leaving.
  useEffect(
    () => () => {
      challenge.current?.dispose();
      challenge.current = null;
    },
    [],
  );

  useEffect(() => {
    if (linked) retryButton.current?.focus();
    else if (step === "code") codeInput.current?.focus();
    else phoneInput.current?.focus();
  }, [step, linked]);

  const primary = variant === "dark" ? "primary" : "primary-light";

  /** POST /me/phone/verify through the session. Returns true on success (and calls onVerified). */
  async function save(failureMessage: (cause: unknown) => string): Promise<boolean> {
    setBusy("save");
    setError(null);
    try {
      onVerified(await verifyPhone());
      return true;
    } catch (cause) {
      setError(failureMessage(cause));
      return false;
    } finally {
      setBusy(null);
    }
  }

  async function sendCode(number: string) {
    if (!captcha.current) return;
    setBusy("send");
    setError(null);
    try {
      challenge.current?.dispose();
      challenge.current = null;
      challenge.current = await startPhoneLink(number, captcha.current, locale);
      setE164(number);
      setCode("");
      setStep("code");
      start(RESEND_SECONDS);
    } catch (cause) {
      const key = mapAuthError(cause, "link");
      if (key === "alreadyLinked") {
        // The account already has a Firebase phone (e.g. an earlier attempt linked it but saving
        // failed): the API only needs a fresh token to record it, so try that before giving up.
        await save(() => t("errors.alreadyLinked"));
      } else {
        setError(t(`errors.${key}`));
      }
    } finally {
      setBusy(null);
    }
  }

  async function onSubmitPhone(event: FormEvent) {
    event.preventDefault();
    const parsed = normalizePhone(phone);
    if (!parsed.ok) {
      setFieldError(
        t(parsed.reason === "empty" ? "errors.phoneEmpty" : "errors.phoneInvalid"),
      );
      phoneInput.current?.focus();
      return;
    }
    setFieldError(null);
    await sendCode(parsed.e164);
  }

  async function onSubmitCode(event: FormEvent) {
    event.preventDefault();
    const digits = code.replace(/\D/g, "");
    if (digits.length !== 6) {
      setFieldError(t("errors.codeInvalid"));
      codeInput.current?.focus();
      return;
    }
    const current = challenge.current;
    if (!current) return;
    setFieldError(null);
    setError(null);
    setBusy("verify");
    try {
      await current.confirm(digits);
    } catch (cause) {
      if (cause instanceof PhoneOwnedError) {
        // The number is already on another Tredeva account (e.g. made on another platform): the
        // SMS code just proved it is theirs, so fold this account into that one automatically.
        setBusy("save");
        try {
          onVerified(await mergePhoneAccount(cause.ownerIdToken));
        } catch (mergeCause) {
          setError(describe(mergeCause));
          setBusy(null);
        }
        return;
      }
      setError(t(`errors.${mapAuthError(cause, "link")}`));
      setBusy(null);
      codeInput.current?.focus();
      return;
    }
    setLinked(true);
    await save(describe);
  }

  const changeNumber = () => {
    challenge.current?.dispose();
    challenge.current = null;
    setError(null);
    setFieldError(null);
    setCode("");
    setStep("phone");
  };

  const errorNotice = error ? (
    <p role="alert" className="type-body-sm text-ctx-error">
      {error}
    </p>
  ) : null;

  return (
    <Card
      variant={variant}
      as="section"
      aria-labelledby={headingId}
      aria-busy={busy !== null || undefined}
      className="flex flex-col gap-5"
    >
      <header className="flex flex-col gap-2">
        <Heading
          id={headingId}
          className={
            Heading === "h1" ? "type-h2 text-ctx-heading" : "type-h3 text-ctx-heading"
          }
        >
          {heading ?? t("phoneVerification.heading")}
        </Heading>
        <p className="type-body text-ctx-body">
          {description ?? t("phoneVerification.description")}
        </p>
      </header>

      {/* Invisible reCAPTCHA host: Firebase renders into a child created per attempt. */}
      <div ref={captcha} />

      {linked ? (
        <div className="flex flex-col gap-5">
          <p role="status" className="type-body-sm text-ctx-body">
            {t("phoneVerification.savePending")}
          </p>
          {error ? <ErrorNotice>{error}</ErrorNotice> : null}
          <Button
            ref={retryButton}
            type="button"
            variant={primary}
            size="lg"
            loading={busy === "save"}
            loadingLabel={t("phoneVerification.saving")}
            onClick={() => void save(describe)}
          >
            {t("phoneVerification.saveRetry")}
          </Button>
        </div>
      ) : step === "phone" ? (
        <form onSubmit={onSubmitPhone} noValidate className="flex flex-col gap-5">
          <Field
            label={tp("label")}
            hint={tp("hint")}
            error={fieldError ?? undefined}
            required
          >
            {(p) => (
              <Input
                {...p}
                ref={phoneInput}
                type="tel"
                name="phone"
                inputMode="tel"
                autoComplete="tel"
                placeholder={tp("placeholder")}
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  setFieldError(null);
                }}
              />
            )}
          </Field>
          {errorNotice}
          <Button
            type="submit"
            variant={primary}
            size="lg"
            loading={busy === "send" || busy === "save"}
            loadingLabel={busy === "save" ? t("phoneVerification.saving") : tp("sending")}
          >
            {tp("send")}
          </Button>
          {onCancel ? (
            <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
              {t("phoneVerification.cancel")}
            </Button>
          ) : null}
        </form>
      ) : (
        <form onSubmit={onSubmitCode} noValidate className="flex flex-col gap-5">
          <p role="status" className="type-body-sm text-ctx-body">
            {tp("codeSent", { phone: maskPhone(e164) })}
          </p>
          <Field
            label={tp("codeLabel")}
            hint={tp("codeHint")}
            error={fieldError ?? undefined}
            required
          >
            {(p) => (
              <Input
                {...p}
                ref={codeInput}
                mono
                name="code"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                value={code}
                onChange={(e) => {
                  setCode(e.target.value.replace(/\D/g, ""));
                  setFieldError(null);
                }}
              />
            )}
          </Field>
          {errorNotice}
          <Button
            type="submit"
            variant={primary}
            size="lg"
            loading={busy === "verify"}
            loadingLabel={tp("verifying")}
          >
            {t("phoneVerification.submit")}
          </Button>
          <div className="flex flex-col items-center gap-1 sm:flex-row sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={remaining > 0 || busy !== null}
              onClick={() => void sendCode(e164)}
            >
              {remaining > 0 ? tp("resendIn", { seconds: remaining }) : tp("resend")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={busy !== null}
              onClick={changeNumber}
            >
              {tp("change")}
            </Button>
          </div>
          {onCancel ? (
            <Button type="button" variant="ghost" size="sm" onClick={onCancel}>
              {t("phoneVerification.cancel")}
            </Button>
          ) : null}
        </form>
      )}
    </Card>
  );
}

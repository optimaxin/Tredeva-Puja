"use client";

import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/field";
import { maskPhone, normalizePhone } from "@/lib/auth/phone";
import { mapAuthError } from "@/lib/firebase/auth-errors";
import { startPhoneSignIn, type PhoneChallenge } from "@/lib/firebase/sign-in";
import { useCountdown } from "./use-countdown";

/** Seconds before "Resend code" becomes available. */
export const RESEND_SECONDS = 30;

export interface PhoneSignInProps {
  /** Wraps the call that completes the Firebase sign-in; resolves after the app session is set up. */
  onSignIn: (complete: () => Promise<void>) => Promise<void>;
}

/** Phone OTP: number step, then code step (with resend timer). Firebase invisible reCAPTCHA. */
export function PhoneSignIn({ onSignIn }: PhoneSignInProps) {
  const t = useTranslations("auth");
  const locale = useLocale();
  const [step, setStep] = useState<"phone" | "code">("phone");
  const [phone, setPhone] = useState("");
  const [e164, setE164] = useState("");
  const [code, setCode] = useState("");
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<"send" | "verify" | null>(null);
  const { remaining, start } = useCountdown();
  const captcha = useRef<HTMLDivElement>(null);
  const challenge = useRef<PhoneChallenge | null>(null);
  const phoneInput = useRef<HTMLInputElement>(null);
  const codeInput = useRef<HTMLInputElement>(null);

  // Release the reCAPTCHA widget when leaving the page.
  useEffect(
    () => () => {
      challenge.current?.dispose();
      challenge.current = null;
    },
    [],
  );

  useEffect(() => {
    if (step === "code") codeInput.current?.focus();
    else phoneInput.current?.focus();
  }, [step]);

  async function sendCode(number: string) {
    if (!captcha.current) return false;
    setBusy("send");
    setError(null);
    try {
      challenge.current?.dispose();
      challenge.current = await startPhoneSignIn(number, captcha.current, locale);
      setE164(number);
      setCode("");
      setStep("code");
      start(RESEND_SECONDS);
      return true;
    } catch (cause) {
      setError(t(`errors.${mapAuthError(cause)}`));
      return false;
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
      await onSignIn(() => current.confirm(digits));
    } catch (cause) {
      setError(t(`errors.${mapAuthError(cause)}`));
      setBusy(null);
    }
  }

  const changeNumber = () => {
    challenge.current?.dispose();
    challenge.current = null;
    setError(null);
    setFieldError(null);
    setCode("");
    setStep("phone");
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Invisible reCAPTCHA host: Firebase renders into a child created per attempt. */}
      <div ref={captcha} />

      {step === "phone" ? (
        <form onSubmit={onSubmitPhone} noValidate className="flex flex-col gap-5">
          <Field
            label={t("signInPage.phone.label")}
            hint={t("signInPage.phone.hint")}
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
                placeholder={t("signInPage.phone.placeholder")}
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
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
            size="lg"
            loading={busy === "send"}
            loadingLabel={t("signInPage.phone.sending")}
          >
            {t("signInPage.phone.send")}
          </Button>
        </form>
      ) : (
        <form onSubmit={onSubmitCode} noValidate className="flex flex-col gap-5">
          <p role="status" className="type-body-sm text-ctx-body">
            {t("signInPage.phone.codeSent", { phone: maskPhone(e164) })}
          </p>
          <Field
            label={t("signInPage.phone.codeLabel")}
            hint={t("signInPage.phone.codeHint")}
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
          {error ? (
            <p role="alert" className="type-body-sm text-ctx-error">
              {error}
            </p>
          ) : null}
          <Button
            type="submit"
            size="lg"
            loading={busy === "verify"}
            loadingLabel={t("signInPage.phone.verifying")}
          >
            {t("signInPage.phone.verify")}
          </Button>
          <div className="flex flex-col items-center gap-1 sm:flex-row sm:justify-between">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={remaining > 0 || busy !== null}
              onClick={() => void sendCode(e164)}
            >
              {remaining > 0
                ? t("signInPage.phone.resendIn", { seconds: remaining })
                : t("signInPage.phone.resend")}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={changeNumber}>
              {t("signInPage.phone.change")}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

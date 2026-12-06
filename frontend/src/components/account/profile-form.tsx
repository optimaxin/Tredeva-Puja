"use client";

import { BadgeCheckIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, type FormEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, Input, Select } from "@/components/ui/field";
import { Skeleton } from "@/components/ui/skeleton";
import { usePathname, useRouter } from "@/i18n/navigation";
import { isLocale, localeNames } from "@/i18n/locales";
import { identityApi, API_LOCALES, type ApiLocale } from "@/lib/api/identity";
import { isApiLocale, validateDisplayName } from "@/lib/validation/profile";
import { useSession } from "@/lib/session";
import { PhoneVerification } from "@/components/auth/phone-verification";
import { useSignOut } from "@/components/auth/use-sign-out";
import { ErrorNotice, SuccessNotice, useIdentityErrorMessage } from "./feedback";

/** Profile: editable display name and language; email and phone are read-only. */
export function ProfileForm() {
  const t = useTranslations("account");
  const locale = useLocale();
  const router = useRouter();
  const pathname = usePathname();
  const describe = useIdentityErrorMessage();
  const { me, setMe } = useSession();
  const signOut = useSignOut();

  const [name, setName] = useState<string | null>(null);
  const [language, setLanguage] = useState<string | null>(null);
  const [nameError, setNameError] = useState<"required" | "tooLong" | null>(null);
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [saved, setSaved] = useState<string | null>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const [verifyingPhone, setVerifyingPhone] = useState(false);
  const [phoneNotice, setPhoneNotice] = useState<string | null>(null);
  const phoneRef = useRef<HTMLDivElement>(null);
  const verifyButton = useRef<HTMLButtonElement>(null);

  if (!me) {
    return (
      <div aria-busy="true" className="flex flex-col gap-4">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
    );
  }

  const nameValue = name ?? me.displayName ?? "";
  const languageValue = language ?? me.locale;

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!me) return;
    setSaved(null);
    setFailure(null);
    const problem = validateDisplayName(nameValue);
    setNameError(problem);
    if (problem) {
      nameRef.current?.focus();
      return;
    }
    setSaving(true);
    try {
      const updated = await identityApi.updateMe({
        displayName: nameValue.trim(),
        locale: isApiLocale(languageValue) ? languageValue : me.locale,
      });
      setMe(updated);
      setName(null);
      setLanguage(null);
      setSaved(t("profile.saved"));
      // The language preference also switches the site, so what they chose is what they see.
      if (updated.locale !== locale) router.replace(pathname, { locale: updated.locale });
    } catch (error) {
      setFailure(describe(error));
    } finally {
      setSaving(false);
    }
  }

  /** Verification is a one-time step: nothing here is rendered for a verified user. */
  const showVerification = verifyingPhone && !me.phoneVerified;

  const readOnly = (label: string, value: string | null) => (
    <div>
      <dt className="type-label text-ctx-heading">{label}</dt>
      <dd className="mt-1 type-body text-ctx-body">{value ?? t("common.none")}</dd>
    </div>
  );

  return (
    <div className="flex flex-col gap-8">
      <Card className="flex flex-col gap-6">
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-6">
          <p className="type-body-sm text-ctx-muted">{t("common.required")}</p>
          <Field
            label={t("profile.displayName")}
            hint={t("profile.displayNameHint")}
            error={nameError ? t(`profile.errors.${nameError}`) : undefined}
            required
          >
            {(p) => (
              <Input
                {...p}
                ref={nameRef}
                name="displayName"
                autoComplete="name"
                value={nameValue}
                onChange={(e) => setName(e.target.value)}
              />
            )}
          </Field>

          <Field label={t("profile.locale")} hint={t("profile.localeHint")}>
            {(p) => (
              <Select
                {...p}
                name="locale"
                value={languageValue}
                onChange={(e) => setLanguage(e.target.value)}
              >
                {API_LOCALES.filter((l: ApiLocale) => isLocale(l) || l === me.locale).map(
                  (l: ApiLocale) => (
                    <option key={l} value={l}>
                      {l === "en"
                        ? t("profile.localeEn")
                        : l === "hi"
                          ? t("profile.localeHi")
                          : localeNames[l]}
                    </option>
                  ),
                )}
              </Select>
            )}
          </Field>

          {failure ? <ErrorNotice>{failure}</ErrorNotice> : null}
          <SuccessNotice message={saved} />

          <div>
            <Button
              type="submit"
              variant="primary-light"
              loading={saving}
              loadingLabel={t("common.saving")}
            >
              {t("common.save")}
            </Button>
          </div>
        </form>
      </Card>

      <Card variant="cream" className="flex flex-col gap-5">
        <dl className="grid gap-5 sm:grid-cols-2">
          {readOnly(t("profile.email"), me.email)}
          <div ref={phoneRef} tabIndex={-1} className="outline-none">
            <dt className="type-label text-ctx-heading">{t("profile.phone")}</dt>
            <dd className="mt-1 flex flex-wrap items-center gap-2 type-body text-ctx-body">
              <span>{me.phone ?? t("common.none")}</span>
              {me.phoneVerified ? (
                <Badge variant="success">
                  <BadgeCheckIcon aria-hidden="true" />
                  {t("profile.phoneVerified")}
                </Badge>
              ) : null}
            </dd>
          </div>
        </dl>
        {me.phoneVerified ? null : (
          <div className="flex flex-col items-start gap-3">
            <p className="type-body-sm text-ctx-body">
              {t("profile.phoneNotVerifiedNote")}
            </p>
            {showVerification ? null : (
              <Button
                ref={verifyButton}
                variant="secondary-light"
                size="sm"
                onClick={() => setVerifyingPhone(true)}
              >
                {t("profile.verifyPhone")}
              </Button>
            )}
          </div>
        )}
        <SuccessNotice message={phoneNotice} />
        <p className="type-body-sm text-ctx-muted">{t("profile.readOnlyHint")}</p>
        <div>
          <p className="type-label text-ctx-heading">{t("profile.roles")}</p>
          <ul className="mt-2 flex flex-wrap gap-2">
            {me.roles.map((role) => (
              <li key={role}>
                <Badge variant="neutral">{t(`profile.roleNames.${role}`)}</Badge>
              </li>
            ))}
          </ul>
        </div>
      </Card>

      {showVerification ? (
        <PhoneVerification
          variant="plain"
          onVerified={() => {
            setVerifyingPhone(false);
            setPhoneNotice(t("profile.phoneVerifiedNow"));
            // The button that opened the card is gone: keep keyboard focus on the phone.
            requestAnimationFrame(() => phoneRef.current?.focus());
          }}
          onCancel={() => {
            setVerifyingPhone(false);
            requestAnimationFrame(() => verifyButton.current?.focus());
          }}
        />
      ) : null}

      <div>
        <Button variant="secondary-light" onClick={() => void signOut()}>
          {t("profile.signOut")}
        </Button>
      </div>
    </div>
  );
}

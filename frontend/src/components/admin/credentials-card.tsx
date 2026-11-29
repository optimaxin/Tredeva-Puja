"use client";

import { CopyIcon, EyeIcon, EyeOffIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, Select } from "@/components/ui/field";
import { buildShareText, type ShareTextInput } from "@/lib/hiring/credentials";

export interface CredentialsCardProps {
  name: string | null;
  loginEmail: string | null;
  temporaryPassword: string;
  loginUrl: string;
  defaultLocale: "en" | "hi";
  /** The message template (the pandit one by default; the temple portal passes its own). */
  buildText?: (input: ShareTextInput) => string;
}

/**
 * The one-time credentials card. The password lives in this component's props only (the parent
 * drops it when the sheet closes), is masked until revealed, and is never written to storage.
 */
export function CredentialsCard({
  name,
  loginEmail,
  temporaryPassword,
  loginUrl,
  defaultLocale,
  buildText = buildShareText,
}: CredentialsCardProps) {
  const t = useTranslations("admin.credentials");
  const [shareLocale, setShareLocale] = useState<"en" | "hi">(defaultLocale);
  const [revealed, setRevealed] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  const shareText = buildText({
    name,
    loginEmail: loginEmail ?? "",
    temporaryPassword,
    loginUrl,
    locale: shareLocale,
  });

  async function copy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(key);
    } catch {
      setCopied(null);
    }
  }

  return (
    <div className="flex flex-col gap-4" data-testid="credentials-card">
      <p
        role="alert"
        className="rounded-lg border border-warning/50 bg-warning/10 p-3 type-body-sm text-warning-ink"
      >
        {t("onlyOnce")}
      </p>
      <dl className="flex flex-col gap-3">
        {loginEmail ? (
          <div>
            <dt className="type-body-sm text-ctx-muted">{t("email")}</dt>
            <dd className="flex flex-wrap items-center gap-2">
              <span
                className="type-body text-ctx-heading"
                data-testid="credentials-email"
              >
                {loginEmail}
              </span>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => void copy("email", loginEmail)}
              >
                <CopyIcon aria-hidden="true" className="size-4" />
                {copied === "email" ? t("copied") : t("copyEmail")}
              </Button>
            </dd>
          </div>
        ) : null}
        <div>
          <dt className="type-body-sm text-ctx-muted">{t("password")}</dt>
          <dd className="flex flex-wrap items-center gap-2">
            <span
              className="font-mono text-lg tracking-wider text-ctx-heading"
              data-testid="credentials-password"
            >
              {revealed
                ? temporaryPassword
                : "•".repeat(Math.min(temporaryPassword.length, 14))}
            </span>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-pressed={revealed}
              onClick={() => setRevealed((v) => !v)}
            >
              {revealed ? (
                <EyeOffIcon aria-hidden="true" className="size-4" />
              ) : (
                <EyeIcon aria-hidden="true" className="size-4" />
              )}
              {revealed ? t("hide") : t("show")}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => void copy("password", temporaryPassword)}
            >
              <CopyIcon aria-hidden="true" className="size-4" />
              {copied === "password" ? t("copied") : t("copyPassword")}
            </Button>
          </dd>
        </div>
      </dl>

      <div className="flex flex-col gap-3 rounded-lg border border-ctx-line p-4">
        <Field label={t("shareLanguage")}>
          {(f) => (
            <Select
              {...f}
              value={shareLocale}
              onChange={(e) => setShareLocale(e.target.value as "en" | "hi")}
            >
              <option value="en">English</option>
              <option value="hi">हिन्दी</option>
            </Select>
          )}
        </Field>
        <pre
          className="max-h-56 overflow-auto rounded-md bg-cream p-3 type-body-sm whitespace-pre-wrap text-ctx-body"
          data-testid="share-text"
        >
          {shareText}
        </pre>
        <div>
          <Button
            type="button"
            size="sm"
            variant="secondary-light"
            onClick={() => void copy("share", shareText)}
          >
            <CopyIcon aria-hidden="true" className="size-4" />
            {copied === "share" ? t("copied") : t("copyMessage")}
          </Button>
        </div>
      </div>
    </div>
  );
}

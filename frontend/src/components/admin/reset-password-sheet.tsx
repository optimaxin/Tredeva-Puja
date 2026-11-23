"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { ErrorNotice } from "@/components/account/feedback";
import { useApiAction } from "@/components/pandit/use-api-action";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { adminHiringApi, type AdminHiringApi } from "@/lib/api/admin-hiring";
import { buildLoginUrl } from "@/lib/hiring/credentials";
import { CredentialsCard } from "./credentials-card";

export interface ResetPasswordSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  applicationId: string;
  applicantName: string | null;
  api?: Pick<AdminHiringApi, "resetPassword">;
}

/** Issues a new temporary password for an existing pandit account. Shown once, then dropped. */
export function ResetPasswordSheet({
  open,
  onOpenChange,
  applicationId,
  applicantName,
  api = adminHiringApi,
}: ResetPasswordSheetProps) {
  const t = useTranslations("admin.resetPassword");
  const locale = useLocale();
  const { busy, error, run } = useApiAction();
  const [password, setPassword] = useState<string | null>(null);
  const locked = password !== null;

  async function reset() {
    const r = await run(() => api.resetPassword(applicationId));
    if (r.ok) setPassword(r.value);
  }

  const close = () => {
    setPassword(null);
    onOpenChange(false);
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : !locked && close())}
    >
      <SheetContent
        className="overflow-y-auto sm:max-w-lg"
        closeLabel={t("close")}
        showCloseButton={!locked}
        onInteractOutside={(e) => locked && e.preventDefault()}
        onEscapeKeyDown={(e) => locked && e.preventDefault()}
      >
        <div className="flex flex-col gap-5 p-4">
          <SheetHeader className="p-0 pr-10">
            <SheetTitle>{t("title")}</SheetTitle>
            <SheetDescription>
              {password ? t("doneBody") : t("body", { name: applicantName ?? "—" })}
            </SheetDescription>
          </SheetHeader>
          {password ? (
            <>
              <CredentialsCard
                name={applicantName}
                loginEmail={null}
                temporaryPassword={password}
                loginUrl={buildLoginUrl(window.location.origin, locale)}
                defaultLocale={locale === "hi" ? "hi" : "en"}
              />
              <Button type="button" onClick={close}>
                {t("saved")}
              </Button>
            </>
          ) : (
            <>
              {error ? <ErrorNotice>{error}</ErrorNotice> : null}
              <div className="flex flex-wrap gap-3">
                <Button type="button" disabled={busy} onClick={() => void reset()}>
                  {busy ? t("working") : t("confirm")}
                </Button>
                <Button type="button" variant="ghost" onClick={close} disabled={busy}>
                  {t("cancel")}
                </Button>
              </div>
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

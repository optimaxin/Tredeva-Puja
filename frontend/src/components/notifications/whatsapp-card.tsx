"use client";

import { MessageCircleIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Card } from "@/components/ui/card";
import { whatsappApi, type WhatsappApi, type WhatsappConsent } from "@/lib/api/whatsapp";

/**
 * WhatsApp opt-in. Renders nothing until the server says the channel is available (it is off by default), and a load
 * failure also renders nothing: this is an extra channel, never a blocker for the notifications page.
 */
export function WhatsappCard({
  api = whatsappApi,
}: {
  api?: Pick<WhatsappApi, "get" | "set">;
}) {
  const t = useTranslations("notifications.whatsapp");
  const describe = useIdentityErrorMessage();
  const [consent, setConsent] = useState<WhatsappConsent | null>(null);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.get().then(
      (c) => {
        if (!cancelled) setConsent(c);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [api]);

  const toggle = useCallback(
    async (next: boolean) => {
      setBusy(true);
      setFailure(null);
      try {
        setConsent(await api.set(next));
      } catch (error) {
        setFailure(describe(error));
      } finally {
        setBusy(false);
      }
    },
    [api, describe],
  );

  if (!consent || !consent.available) return null;
  const on = consent.status === "opted_in";
  // Turning it OFF is always allowed; turning it ON needs a verified number.
  const disabled = busy || (!on && !consent.hasVerifiedPhone);

  return (
    <Card variant="cream" className="flex flex-col gap-3" data-testid="whatsapp-card">
      <h2 className="flex items-center gap-2 type-h3 text-ctx-heading">
        <MessageCircleIcon aria-hidden="true" className="size-6 text-ctx-accent" />
        {t("title")}
      </h2>
      <p className="type-body-sm text-ctx-body">{t("body")}</p>
      <label className="flex min-h-11 items-center gap-3 type-label text-ctx-heading">
        <input
          type="checkbox"
          className="size-5 accent-current"
          checked={on}
          disabled={disabled}
          onChange={(e) => void toggle(e.target.checked)}
        />
        {busy ? t("saving") : t("toggle")}
      </label>
      {!on && !consent.hasVerifiedPhone ? (
        <p className="type-body-sm text-ctx-muted">{t("needsPhone")}</p>
      ) : null}
      {failure ? <ErrorNotice>{failure}</ErrorNotice> : null}
    </Card>
  );
}

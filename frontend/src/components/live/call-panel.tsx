"use client";

import { MicIcon, MicOffIcon, PhoneIcon, PhoneOffIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { useRealtimeEvent } from "@/components/realtime/realtime-provider";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { ConversationApi } from "@/lib/api/conversation";
import { useCall, type LivekitLoader } from "./use-call";

/**
 * In-app voice call (the only way the two people talk: phone numbers are never shared). Shown
 * only while `callAvailable`. An incoming-call event raises a polite banner; joining asks for the
 * microphone, and the panel offers mute and hang up. Audio is played from a hidden element.
 */
export function CallPanel({
  bookingId,
  api,
  partyName,
  loader,
}: {
  bookingId: string;
  api: Pick<ConversationApi, "callToken">;
  partyName: string;
  /** Injectable for tests. */
  loader?: LivekitLoader;
}) {
  const t = useTranslations("live.call");
  const describe = useIdentityErrorMessage();
  const call = useCall(bookingId, api, loader);
  const [ringing, setRinging] = useState(false);

  useRealtimeEvent("call.incoming", (e) => {
    if (e.bookingId === bookingId) setRinging(true);
  });

  const inCall = call.phase === "active";
  const busy = call.phase === "connecting";
  const join = () => {
    setRinging(false);
    void call.start();
  };

  return (
    <Card className="flex flex-col gap-4" data-testid="call-panel">
      <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
      <div role="status" aria-live="polite" className="flex flex-col gap-2">
        {ringing && !inCall ? (
          <p className="rounded-lg border border-gold/40 bg-gold/10 p-3 type-body-sm text-ctx-heading">
            {t("incoming", { name: partyName })}
          </p>
        ) : null}
        {inCall ? (
          <p className="type-body text-ctx-body" data-testid="call-state">
            {call.remoteJoined
              ? t("connected", { name: partyName })
              : t("waiting", { name: partyName })}
          </p>
        ) : null}
        {call.micDenied ? (
          <p className="rounded-lg border border-warning/40 bg-warning/10 p-3 type-body-sm text-warning-ink">
            {t("micDenied", { name: partyName })}
          </p>
        ) : null}
      </div>
      {call.phase === "error" ? <ErrorNotice>{describe(call.error)}</ErrorNotice> : null}
      {inCall ? (
        <div className="flex flex-col gap-3 sm:flex-row">
          <Button
            variant="secondary-light"
            onClick={() => void call.toggleMute()}
            aria-pressed={call.muted}
          >
            {call.muted ? (
              <MicOffIcon aria-hidden="true" className="size-5" />
            ) : (
              <MicIcon aria-hidden="true" className="size-5" />
            )}
            {call.muted ? t("unmute") : t("mute")}
          </Button>
          <Button variant="primary-light" onClick={call.hangUp}>
            <PhoneOffIcon aria-hidden="true" className="size-5" />
            {t("hangUp")}
          </Button>
        </div>
      ) : (
        <>
          <p className="type-body-sm text-ctx-muted">{t("hint", { name: partyName })}</p>
          <Button
            variant="primary-light"
            className="self-start"
            onClick={join}
            loading={busy}
            loadingLabel={t("connecting")}
          >
            <PhoneIcon aria-hidden="true" className="size-5" />
            {ringing ? t("answer") : t("start", { name: partyName })}
          </Button>
        </>
      )}
    </Card>
  );
}

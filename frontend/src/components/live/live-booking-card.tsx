"use client";

import { DownloadIcon, VideoIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import { ErrorNotice, useIdentityErrorMessage } from "@/components/account/feedback";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import {
  customerLiveApi,
  panditLiveApi,
  type LiveApi,
  type LiveRole,
} from "@/lib/api/live";
import { formatDateTimeIst } from "@/lib/bookings/time";
import type { LiveInfo } from "@/lib/live/types";

/**
 * "Join the live video puja" card for an online booking (customer booking page, pandit job page),
 * plus the recording download for the customer once it is ready. Quiet when the server says this
 * booking has no live session (404, LIVE_NOT_ONLINE_BOOKING, not configured): the audio call panel
 * and everything else on the page are untouched.
 */
export function LiveBookingCard({
  role,
  bookingId,
  api,
  open = (url) => window.location.assign(url),
}: {
  role: LiveRole;
  bookingId: string;
  api?: Pick<LiveApi, "info" | "recording">;
  /** Injectable for tests. */
  open?: (url: string) => void;
}) {
  const t = useTranslations("liveVideo.card");
  const locale = useLocale();
  const describe = useIdentityErrorMessage();
  const live = api ?? (role === "pandit" ? panditLiveApi : customerLiveApi);
  const [info, setInfo] = useState<LiveInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    let cancelled = false;
    live.info(bookingId).then(
      (r) => {
        if (!cancelled) setInfo(r);
      },
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, [live, bookingId]);

  const download = useCallback(async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await live.recording(bookingId);
      open(r.url);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  }, [live, bookingId, open]);

  if (!info) return null;
  const base =
    role === "pandit"
      ? `/pandit/jobs/${bookingId}/live`
      : `/account/bookings/${bookingId}/live`;
  const over = info.state === "ended" || info.state === "failed";
  const recordingReady = role === "customer" && info.recording.state === "ready";
  // Nothing to say about a finished session without a recording.
  if (over && !recordingReady) return null;

  return (
    <Card className="flex flex-col gap-3" data-testid="live-booking-card">
      <h2 className="type-h3 text-ctx-heading">{t("title")}</h2>
      {!over ? (
        <>
          <p className="type-body text-ctx-body">
            {info.canJoin
              ? t("open")
              : info.opensAt
                ? t("opensAt", { time: formatDateTimeIst(info.opensAt, locale) })
                : t("later")}
          </p>
          <Button asChild variant="primary-light" size="sm" className="self-start">
            <Link href={base}>
              <VideoIcon aria-hidden="true" className="size-5" />
              {info.canJoin ? t("join") : t("details")}
            </Link>
          </Button>
        </>
      ) : null}
      {recordingReady ? (
        <div className="flex flex-col gap-2">
          <p className="type-body-sm text-ctx-body">{t("recordingReady")}</p>
          {error ? <ErrorNotice>{describe(error)}</ErrorNotice> : null}
          <Button
            variant="secondary-light"
            size="sm"
            className="self-start"
            onClick={() => void download()}
            loading={busy}
            loadingLabel={t("preparing")}
          >
            <DownloadIcon aria-hidden="true" className="size-5" />
            {t("download")}
          </Button>
        </div>
      ) : null}
    </Card>
  );
}

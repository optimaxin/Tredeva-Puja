"use client";

import { ClockIcon, ExternalLinkIcon, VideoOffIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { embeddableStreamUrl, safeRecordingUrl, streamPhase } from "@/lib/temples/stream";
import type { TempleBookingView } from "@/lib/temples/types";

/**
 * The live stream of a booking. The iframe exists ONLY when the API returned a `streamUrl` for this
 * booking (booker, live mode, confirmed, inside the window) AND the link passes the client-side
 * allowlist (https, YouTube /embed/<id>, or the configured LiveKit host). Without a link it shows
 * a calm explanation, never an empty frame and never a guessed URL.
 *
 * The frame is sandboxed (scripts and same-origin for the player itself, no top navigation, no
 * forms, no popups) and gets no referrer path.
 */
export function StreamEmbed({
  booking,
  now,
  liveKitHost,
}: {
  booking: TempleBookingView;
  now: Date;
  /** Test hook; defaults to NEXT_PUBLIC_LIVEKIT_EMBED_HOST. */
  liveKitHost?: string | null;
}) {
  const t = useTranslations("temples.stream");
  const locale = useLocale();
  const phase = streamPhase(booking, now);
  const src = embeddableStreamUrl(booking.streamUrl, liveKitHost);

  if (phase === "not-live") return null;

  if (src) {
    return (
      <section
        aria-labelledby="stream-heading"
        className="flex flex-col gap-3"
        data-testid="stream-embed"
      >
        <h2 id="stream-heading" className="type-h2 text-ctx-heading">
          {t("title")}
        </h2>
        <div className="aspect-video w-full overflow-hidden rounded-lg border border-ctx-line bg-ink">
          <iframe
            src={src}
            title={t("frameTitle")}
            className="size-full border-0"
            loading="lazy"
            sandbox="allow-scripts allow-same-origin allow-presentation"
            allow="fullscreen; picture-in-picture"
            allowFullScreen
            referrerPolicy="strict-origin-when-cross-origin"
          />
        </div>
        <p className="type-body-sm text-ctx-muted">{t("privacy")}</p>
      </section>
    );
  }

  return (
    <Card variant="cream" className="flex flex-col gap-3" data-testid="stream-pending">
      <div className="flex items-center gap-3">
        {phase === "ended" ? (
          <VideoOffIcon aria-hidden="true" className="size-6 text-ctx-muted" />
        ) : (
          <ClockIcon aria-hidden="true" className="size-6 text-gold-ink" />
        )}
        <h2 className="type-h3 text-ctx-heading">
          {phase === "ended" ? t("endedTitle") : t("waitingTitle")}
        </h2>
      </div>
      <p className="type-body text-ctx-body">
        {phase === "ended"
          ? t("endedBody")
          : phase === "waiting"
            ? t("waitingBody", { when: formatDateTimeIst(booking.slot.startsAt, locale) })
            : t("openNoLink")}
      </p>
    </Card>
  );
}

/** The recording link (recording mode, after the slot): a plain https link, never an iframe. */
export function RecordingLink({ booking }: { booking: TempleBookingView }) {
  const t = useTranslations("temples.stream");
  if (booking.viewingMode !== "recording" || booking.status !== "confirmed") return null;
  const href = safeRecordingUrl(booking.recordingUrl);
  return (
    <Card variant="cream" className="flex flex-col gap-3" data-testid="recording">
      <h2 className="type-h3 text-ctx-heading">{t("recordingTitle")}</h2>
      {href ? (
        <Button asChild variant="primary-light" size="sm" className="self-start">
          <a href={href} target="_blank" rel="noopener noreferrer">
            {t("watchRecording")}
            <ExternalLinkIcon aria-hidden="true" className="size-4" />
          </a>
        </Button>
      ) : (
        <p className="type-body text-ctx-body">{t("recordingPending")}</p>
      )}
    </Card>
  );
}

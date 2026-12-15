"use client";

import {
  CameraIcon,
  CameraOffIcon,
  MicIcon,
  MicOffIcon,
  PhoneOffIcon,
  UserRoundIcon,
  VideoIcon,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useCallback, useEffect, useState } from "react";
import {
  ErrorNotice,
  ListSkeleton,
  useIdentityErrorMessage,
} from "@/components/account/feedback";
import { useResource } from "@/components/account/use-resource";
import { useNow } from "@/components/bookings/use-now";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Link } from "@/i18n/navigation";
import { isIdentityApiError } from "@/lib/api/identity";
import {
  customerLiveApi,
  panditLiveApi,
  type LiveApi,
  type LiveRole,
} from "@/lib/api/live";
import { formatDateTimeIst } from "@/lib/bookings/time";
import { formatCountdown, joinWindow } from "@/lib/live/window";
import type { LiveInfo, RecommendedMode } from "@/lib/live/types";
import { cn } from "@/lib/utils";
import { PreCallCheck, type Measure } from "./pre-call-check";
import {
  useVideoRoom,
  type VideoLivekitLoader,
  type VideoRoomState,
} from "./use-video-room";

type JoinApi = Pick<LiveApi, "info" | "token" | "networkCheck" | "setRecordingConsent">;

/**
 * The live-video page for one booking, for the customer and (own consent, own routes) the pandit.
 * States: loading, not open yet (countdown to opensAt), blocked, closed, open (consent, network
 * test, join), and in the room (connecting, connected, reconnecting, ended, permission problems).
 */
export function VideoJoinView({
  role,
  bookingId,
  api,
  loader,
  measure,
  backHref,
}: {
  role: LiveRole;
  bookingId: string;
  api?: JoinApi;
  loader?: VideoLivekitLoader;
  measure?: Measure;
  backHref: string;
}) {
  const t = useTranslations("liveVideo");
  const describe = useIdentityErrorMessage();
  const live = api ?? (role === "pandit" ? panditLiveApi : customerLiveApi);
  const load = useCallback(() => live.info(bookingId), [live, bookingId]);
  const { state, reload, refresh } = useResource(load);
  const onChanged = useCallback(() => void refresh().catch(() => undefined), [refresh]);
  const room = useVideoRoom(bookingId, live, loader);
  const inRoom =
    room.phase !== "idle" && room.phase !== "ended" && room.phase !== "error";

  let body: React.ReactNode;
  if (state.status === "loading") body = <ListSkeleton rows={2} label={t("loading")} />;
  else if (state.status === "error") {
    const e = state.error;
    const notOnline = isIdentityApiError(e) && e.code === "LIVE_NOT_ONLINE_BOOKING";
    body = notOnline ? (
      <StatusCard
        title={t("notOnline.title")}
        body={t("notOnline.body")}
        backHref={backHref}
      />
    ) : (
      <ErrorNotice onRetry={reload} retryLabel={t("retry")}>
        {t("loadError")} {describe(e)}
      </ErrorNotice>
    );
  } else if (inRoom) {
    body = <RoomView room={room} bindings={room} role={role} backHref={backHref} />;
  } else if (room.phase === "ended") {
    body = (
      <StatusCard title={t("ended.title")} body={t("ended.body")} backHref={backHref}>
        <Button
          variant="secondary-light"
          size="sm"
          onClick={() => window.location.reload()}
        >
          {t("ended.rejoin")}
        </Button>
      </StatusCard>
    );
  } else {
    body = (
      <Gate
        info={state.data}
        role={role}
        bookingId={bookingId}
        api={live}
        room={room}
        measure={measure}
        backHref={backHref}
        onChanged={onChanged}
      />
    );
  }

  return (
    <div className="flex flex-col gap-6" data-testid="video-join">
      <Link
        href={backHref}
        className="inline-flex min-h-11 items-center type-body-sm text-ctx-muted hover:text-ctx-heading"
      >
        ← {t("back")}
      </Link>
      {room.phase === "error" ? <JoinError error={room.error} /> : null}
      {body}
    </div>
  );
}

function JoinError({ error }: { error: unknown }) {
  const t = useTranslations("liveVideo");
  const describe = useIdentityErrorMessage();
  return (
    <ErrorNotice>
      {t("joinError")} {describe(error)}
    </ErrorNotice>
  );
}

function StatusCard({
  title,
  body,
  backHref,
  children,
}: {
  title: string;
  body: string;
  backHref?: string;
  children?: React.ReactNode;
}) {
  const t = useTranslations("liveVideo");
  return (
    <Card className="flex flex-col items-start gap-3" data-testid="live-status">
      <h2 className="type-h3 text-ctx-heading">{title}</h2>
      <p className="type-body text-ctx-body">{body}</p>
      <div className="flex flex-wrap gap-2">
        {children}
        {backHref ? (
          <Button asChild variant="secondary-light" size="sm">
            <Link href={backHref}>{t("backToBooking")}</Link>
          </Button>
        ) : null}
      </div>
    </Card>
  );
}

function Gate({
  info,
  role,
  bookingId,
  api,
  room,
  measure,
  backHref,
  onChanged,
}: {
  info: LiveInfo;
  role: LiveRole;
  bookingId: string;
  api: JoinApi;
  room: VideoRoomState;
  measure?: Measure;
  backHref: string;
  onChanged: () => void;
}) {
  const t = useTranslations("liveVideo");
  const locale = useLocale();
  const now = useNow(true, 1000);
  const win = joinWindow(info, now.getTime());

  // Once the opening time has passed the server decides (canJoin follows the booking status and the
  // clock): ask again at once, then every 10 s while it still says no.
  const kind = win.kind;
  const opensIn = win.kind === "not-open" ? win.msUntilOpen : null;
  useEffect(() => {
    if (kind !== "blocked") return;
    onChanged();
    const id = setInterval(onChanged, 10_000);
    return () => clearInterval(id);
  }, [kind, onChanged]);

  if (win.kind === "closed")
    return (
      <StatusCard title={t("closed.title")} body={t("closed.body")} backHref={backHref} />
    );
  if (opensIn !== null)
    return (
      <Card className="flex flex-col gap-3" data-testid="live-countdown">
        <h2 className="type-h3 text-ctx-heading">{t("notOpen.title")}</h2>
        <p className="type-body text-ctx-body">
          {info.opensAt
            ? t("notOpen.body", { time: formatDateTimeIst(info.opensAt, locale) })
            : t("notOpen.bodyNoTime")}
        </p>
        <p
          role="timer"
          aria-label={t("notOpen.timer")}
          className="type-numeral text-[2.5rem] leading-none text-ctx-accent tabular-nums"
          data-testid="countdown"
        >
          {formatCountdown(opensIn)}
        </p>
        <p className="type-body-sm text-ctx-muted">{t("notOpen.hint")}</p>
      </Card>
    );
  if (win.kind === "blocked")
    return (
      <StatusCard
        title={t("blocked.title")}
        body={t("blocked.body")}
        backHref={backHref}
      />
    );
  return (
    <ReadyToJoin
      info={info}
      role={role}
      bookingId={bookingId}
      api={api}
      room={room}
      measure={measure}
    />
  );
}

function ReadyToJoin({
  info,
  role,
  bookingId,
  api,
  room,
  measure,
}: {
  info: LiveInfo;
  role: LiveRole;
  bookingId: string;
  api: JoinApi;
  room: VideoRoomState;
  measure?: Measure;
}) {
  const t = useTranslations("liveVideo");
  const describe = useIdentityErrorMessage();
  const [mode, setMode] = useState<RecommendedMode | null>(null);
  const mine =
    role === "pandit" ? info.recording.panditConsent : info.recording.customerConsent;
  const other =
    role === "pandit" ? info.recording.customerConsent : info.recording.panditConsent;
  const [consent, setConsent] = useState(mine);
  const [consentBusy, setConsentBusy] = useState(false);
  const [consentError, setConsentError] = useState<unknown>(null);
  const started = info.state === "live";

  async function changeConsent(next: boolean) {
    setConsentBusy(true);
    setConsentError(null);
    try {
      await api.setRecordingConsent(bookingId, next);
      setConsent(next);
    } catch (e) {
      setConsentError(e);
    } finally {
      setConsentBusy(false);
    }
  }

  const testing = mode === null;
  return (
    <Card className="flex flex-col gap-5" data-testid="ready-to-join">
      <div>
        <h2 className="type-h3 text-ctx-heading">{t("ready.title")}</h2>
        <p className="mt-1 type-body-sm text-ctx-body">{t("ready.body")}</p>
      </div>

      <PreCallCheck
        bookingId={bookingId}
        api={api}
        onResult={setMode}
        measure={measure}
      />

      {info.recording.enabled ? (
        <fieldset className="flex flex-col gap-2" data-testid="recording-consent">
          <legend className="type-label text-ctx-heading">{t("consent.title")}</legend>
          <label className="flex min-h-11 cursor-pointer items-start gap-3 type-body-sm text-ctx-body">
            <input
              type="checkbox"
              checked={consent}
              disabled={consentBusy || started}
              onChange={(e) => void changeConsent(e.target.checked)}
              className="mt-0.5 size-6 shrink-0 accent-gold"
            />
            <span>
              {t(role === "pandit" ? "consent.labelPandit" : "consent.labelCustomer")}
            </span>
          </label>
          <p className="type-body-sm text-ctx-muted">
            {consent && other
              ? t("consent.both")
              : consent
                ? t("consent.waitingOther")
                : t("consent.off")}
          </p>
          {started ? (
            <p className="type-body-sm text-ctx-muted">{t("consent.locked")}</p>
          ) : null}
          {consentError ? <ErrorNotice>{describe(consentError)}</ErrorNotice> : null}
        </fieldset>
      ) : null}

      <div className="flex flex-col gap-2 sm:flex-row">
        <Button
          onClick={() => void room.join(false)}
          disabled={testing}
          variant="primary-light"
          loading={room.phase === "connecting"}
          loadingLabel={t("connecting")}
        >
          <VideoIcon aria-hidden="true" className="size-5" />
          {mode === "audio" ? t("ready.joinVideoAnyway") : t("ready.joinVideo")}
        </Button>
        <Button
          onClick={() => void room.join(true)}
          disabled={testing}
          variant={mode === "audio" ? "primary-light" : "secondary-light"}
        >
          <MicIcon aria-hidden="true" className="size-5" />
          {t("ready.joinAudio")}
        </Button>
      </div>
      <p className="type-body-sm text-ctx-muted">{t("ready.permissions")}</p>
    </Card>
  );
}

function RoomView({
  room,
  bindings,
  role,
  backHref,
}: {
  room: VideoRoomState;
  bindings: Pick<VideoRoomState, "bindLocalVideo" | "bindRemoteVideo">;
  role: LiveRole;
  backHref: string;
}) {
  const t = useTranslations("liveVideo.room");
  const other = t(role === "pandit" ? "customer" : "pandit");
  const { bindLocalVideo, bindRemoteVideo } = bindings;
  const showRemote = room.remoteHasVideo && room.remoteJoined;
  return (
    <div className="flex flex-col gap-4" data-testid="live-room">
      <div
        role="status"
        aria-live="polite"
        className="flex flex-col gap-2"
        data-testid="room-status"
      >
        {room.phase === "connecting" ? (
          <p className="type-body-sm text-ctx-muted">{t("connecting")}</p>
        ) : null}
        {room.phase === "reconnecting" ? (
          <p
            data-testid="reconnecting"
            className="rounded-lg border border-warning/40 bg-warning/10 p-3 type-body-sm text-warning-ink"
          >
            {t("reconnecting")}
          </p>
        ) : null}
        {room.phase === "connected" && !room.remoteJoined ? (
          <p className="type-body-sm text-ctx-body">{t("waiting", { name: other })}</p>
        ) : null}
        {room.fallback ? (
          <p
            data-testid="fallback-note"
            className="rounded-lg border border-warning/40 bg-warning/10 p-3 type-body-sm text-warning-ink"
          >
            {t(`fallback.${room.fallback}`)}
          </p>
        ) : null}
        {room.failure ? (
          <p
            data-testid="device-note"
            className="rounded-lg border border-warning/40 bg-warning/10 p-3 type-body-sm text-warning-ink"
          >
            {t(`failure.${room.failure}`)}
          </p>
        ) : null}
      </div>

      <div className="surface-dark relative aspect-video w-full overflow-hidden rounded-lg bg-indigo-deep">
        <video
          ref={bindRemoteVideo}
          autoPlay
          playsInline
          className={cn("size-full object-cover", !showRemote && "invisible")}
        />
        {!showRemote ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center text-on-dark-muted">
            <UserRoundIcon aria-hidden="true" className="size-14 text-gold" />
            <p className="type-body-sm">
              {room.remoteJoined
                ? room.audioOnly
                  ? t("audioOnlyThem", { name: other })
                  : t("noVideoThem", { name: other })
                : t("waiting", { name: other })}
            </p>
          </div>
        ) : null}
        <video
          ref={bindLocalVideo}
          autoPlay
          playsInline
          muted
          aria-label={t("you")}
          className={cn(
            "absolute right-2 bottom-2 aspect-video w-24 rounded-md border border-dark-border bg-indigo object-cover sm:w-36",
            !room.cameraOn && "hidden",
          )}
        />
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          variant="secondary-light"
          size="sm"
          onClick={() => void room.toggleMute()}
          aria-pressed={room.muted}
        >
          {room.muted ? (
            <MicOffIcon aria-hidden="true" className="size-5" />
          ) : (
            <MicIcon aria-hidden="true" className="size-5" />
          )}
          {room.muted ? t("unmute") : t("mute")}
        </Button>
        <Button
          variant="secondary-light"
          size="sm"
          onClick={() => void room.setAudioOnly(!room.audioOnly)}
          aria-pressed={room.audioOnly}
          disabled={room.phase !== "connected"}
        >
          {room.audioOnly ? (
            <CameraIcon aria-hidden="true" className="size-5" />
          ) : (
            <CameraOffIcon aria-hidden="true" className="size-5" />
          )}
          {room.audioOnly ? t("videoOn") : t("audioOnly")}
        </Button>
        <Button variant="primary-light" size="sm" onClick={room.leave}>
          <PhoneOffIcon aria-hidden="true" className="size-5" />
          {t("leave")}
        </Button>
      </div>
      <p className="type-body-sm text-ctx-muted">
        <Link href={backHref} className="underline">
          {t("keepInMind")}
        </Link>
      </p>
    </div>
  );
}
